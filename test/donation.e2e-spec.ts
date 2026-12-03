import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { ChainService } from '../src/features/chain/chain.service.js';
import { CHAIN_DRIVER } from '../src/features/chain/chain.types.js';
import { DonationService } from '../src/features/donation/donation.service.js';
import { WalletService } from '../src/features/wallet/wallet.service.js';
import type { MembershipRole } from '../src/generated/prisma/enums.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { API, ORIGIN, bootstrapAdmin, createTestApp, login, register, resetDatabase, seeded, testAdmin } from './e2e/helpers.js';
import type { FakeChainDriver } from './e2e/fake-chain.driver.js';

type Person = { cookie: string; csrfToken: string; accountId: string };

// S6 checklist tests 1, 2, 3, 5 and 6 (implementation-plan.md); 4 is in wallet and provider-order specs,
// 7–9 in provider-order.e2e-spec.ts.
describe('Donations (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let chain: FakeChainDriver;
  let chainService: ChainService;
  let wallets: WalletService;

  beforeAll(async () => {
    app = await createTestApp();
    prisma = app.get(PrismaService);
    chain = app.get<FakeChainDriver>(CHAIN_DRIVER);
    chainService = app.get(ChainService);
    wallets = app.get(WalletService);
  });

  beforeEach(async () => {
    await resetDatabase(app);
    chain.reset();
  });

  afterAll(async () => {
    await app.close();
  });

  async function person(name: string): Promise<Person> {
    const email = `${name}@example.com`;
    const created = await register(app, { email, displayName: name }).expect(201);
    return { accountId: created.body.id as string, ...(await login(app, { email })) };
  }

  const post = (path: string, who: Person, body: object) =>
    request(app.getHttpServer()).post(`${API}${path}`).set('Cookie', who.cookie).set('Origin', ORIGIN).set('X-CSRF-Token', who.csrfToken).send(body);

  async function fund(who: Person, amount: string) {
    const wallet = (await wallets.findByAccountId(who.accountId))!;
    chain.fund(wallet.address, chainService.toUnits(amount));
    return wallet;
  }

  const monetary = async () => (await prisma.resourceCategory.findUniqueOrThrow({ where: { code: 'MONETARY' } })).id;
  const fundsItem = async (target = '150') => ({ categoryId: await monetary(), description: 'Funds for cooking fuel', targetQuantity: target, unit: 'TRNSK' });

  // A member asks for 150 TRNSK in an active event; the donor holds `balance` TRNSK.
  async function world(balance = '500') {
    const creator = await person('creator');
    const requester = await person('requester');
    const donor = await person('donor');
    const lead = await prisma.organization.create({ data: { applicantId: creator.accountId, name: 'Lead Org', type: 'NGO', verificationStatus: 'VERIFIED' } });
    const event = await prisma.event.create({ data: { createdById: creator.accountId, title: 'Simulated flood relief', status: 'ACTIVE' } });
    await prisma.eventParticipation.create({ data: { eventId: event.id, organizationId: lead.id, invitedById: creator.accountId, role: 'LEAD', status: 'ACTIVE', acceptedAt: new Date() } });
    const created = await post(`/events/${event.id}/requests`, requester, {
      title: 'Cooking fuel', description: 'Synthetic request.', locationId: seeded.bukitJalil,
      items: [await fundsItem()],
    }).expect(201);
    const donorWallet = await fund(donor, balance);
    const requesterWallet = (await wallets.findByAccountId(requester.accountId))!;
    return { creator, event, requester, donor, donorWallet, requesterWallet, requestId: created.body.id as string, itemId: created.body.items[0].id as string };
  }

  // A verified organization taking part in the event, with its wallet as apply creates it.
  async function participatingOrganization(eventId: string, invitedById: string, members: [Person, MembershipRole][]) {
    const org = await prisma.organization.create({
      data: {
        applicantId: members[0][0].accountId, name: 'Partner Org', type: 'NGO', verificationStatus: 'VERIFIED',
        wallet: { create: wallets.toStoredWallet(wallets.generateWallet()) },
      },
      select: { id: true, wallet: { select: { id: true, address: true } } },
    });
    for (const [who, role] of members) await prisma.organizationMembership.create({ data: { organizationId: org.id, accountId: who.accountId, role } });
    await prisma.eventParticipation.create({ data: { eventId, organizationId: org.id, invitedById, role: 'PARTICIPANT', status: 'ACTIVE', acceptedAt: new Date() } });
    return { id: org.id, wallet: org.wallet! };
  }

  // 1.
  it('confirms a donation, moves the tokens and shows a public receipt; filling the target meets the request', async () => {
    const w = await world();
    const donations = `/requests/${w.requestId}/items/${w.itemId}/donations`;

    const first = await post(donations, w.donor, { amount: '100' }).expect(201);
    expect(first.body).toMatchObject({ status: 'CONFIRMED', tokenAmount: '100', network: 'SEPOLIA', recipient: { type: 'MEMBER' }, chainTxHash: expect.stringMatching(/^0x/) });
    await expect(chainService.balances(w.requesterWallet.address)).resolves.toMatchObject({ trnsk: '100' });
    await expect(prisma.activityLog.findMany({ where: { subjectId: first.body.id }, orderBy: { occurredAt: 'asc' }, select: { action: true } }))
      .resolves.toEqual([{ action: 'DONATION_CREATED' }, { action: 'DONATION_CONFIRMED' }]);

    await post(donations, w.donor, { amount: '51' }).expect(409); // only 50 still needed
    await post(donations, w.donor, { amount: '50' }).expect(201);

    const item = await prisma.requestItem.findUniqueOrThrow({ where: { id: w.itemId } });
    expect(item.status).toBe('TARGET_MET');
    await expect(prisma.aidRequest.findUniqueOrThrow({ where: { id: w.requestId } })).resolves.toMatchObject({ status: 'TARGET_MET' });

    const publicView = await request(app.getHttpServer()).get(`${API}/public/events/${w.event.id}`).expect(200);
    const publicItem = publicView.body.requests[0].items[0];
    expect(publicItem.progress).toEqual({ completedQuantity: '150', committedQuantity: '0', pendingQuantity: '0', availableQuantity: '0' });
    expect(publicItem.receipts.map((r: { tokenAmount: string }) => r.tokenAmount)).toEqual(['50', '100']);
    expect(publicItem.receipts[0].chainTxHash).toMatch(/^0x[0-9a-f]{64}$/);
    expect(JSON.stringify(publicView.body)).not.toContain(w.donor.accountId);
    expect(JSON.stringify(publicView.body)).not.toContain('donor@example.com');

    const mine = await request(app.getHttpServer()).get(`${API}/donations/mine`).set('Cookie', w.donor.cookie).expect(200);
    expect(mine.body.total).toBe(2);
  });

  // 2.
  it("lets an organization request funds into its own wallet and receive a donation there", async () => {
    const w = await world();
    const coordinator = await person('coordinator');
    const org = await participatingOrganization(w.event.id, w.creator.accountId, [[coordinator, 'COORDINATOR']]);

    const created = await post(`/events/${w.event.id}/requests`, coordinator, {
      title: 'Shelter fuel', description: 'Synthetic request.', locationId: seeded.bukitJalil, asOrganization: true,
      items: [await fundsItem('80')],
    }).expect(201);
    const donation = await post(`/requests/${created.body.id}/items/${created.body.items[0].id}/donations`, w.donor, { amount: '80' }).expect(201);

    expect(donation.body).toMatchObject({ status: 'CONFIRMED', recipient: { type: 'ORGANIZATION', organization: { id: org.id, name: 'Partner Org' } } });
    await expect(chainService.balances(org.wallet.address)).resolves.toMatchObject({ trnsk: '80' });
    await expect(chainService.balances(w.requesterWallet.address)).resolves.toMatchObject({ trnsk: '0' });
  });

  // 3.
  it('refuses the admin, the requester, more than needed or held, a goods item, a closed event and a met item', async () => {
    const w = await world('500');
    const donations = `/requests/${w.requestId}/items/${w.itemId}/donations`;
    await bootstrapAdmin(app).expect(201);
    const systemAdmin = { accountId: '', ...(await login(app, testAdmin)) };

    await post(donations, systemAdmin, { amount: '10' }).expect(403);
    await post(donations, w.requester, { amount: '10' }).expect(403);
    await post(donations, w.donor, { amount: '151' }).expect(409); // more than the item needs

    // Any member of a requesting organization, whatever the role, is the requester.
    const coordinator = await person('coordinator');
    const staff = await person('staff');
    await participatingOrganization(w.event.id, w.creator.accountId, [[coordinator, 'COORDINATOR'], [staff, 'STAFF']]);
    const orgRequest = await post(`/events/${w.event.id}/requests`, coordinator, {
      title: 'Org fuel', description: 'Synthetic request.', locationId: seeded.bukitJalil, asOrganization: true,
      items: [await fundsItem('50'), { categoryId: seeded.food, description: 'Food packs', targetQuantity: '10', unit: 'pack' }],
    }).expect(201);
    await fund(staff, '20');
    const [orgFunds, orgGoods] = orgRequest.body.items as { id: string }[];
    await post(`/requests/${orgRequest.body.id}/items/${orgFunds.id}/donations`, staff, { amount: '5' }).expect(403);
    await post(`/requests/${orgRequest.body.id}/items/${orgGoods.id}/donations`, w.donor, { amount: '5' }).expect(400);

    // More than the donor holds.
    const poor = await person('poor');
    await fund(poor, '3');
    await post(donations, poor, { amount: '5' }).expect(409);

    // A met item, then a closed event.
    await post(donations, w.donor, { amount: '150' }).expect(201);
    await post(donations, w.donor, { amount: '1' }).expect(409);
    await prisma.event.update({ where: { id: w.event.id }, data: { status: 'CLOSED' } });
    await post(`/requests/${orgRequest.body.id}/items/${orgFunds.id}/donations`, w.donor, { amount: '5' }).expect(409);

    await expect(prisma.donation.count({ where: { status: 'CONFIRMED' } })).resolves.toBe(1);
  });

  // 5.
  it('leaves a reverted donation FAILED and uncounted, and frees its share of the need', async () => {
    const w = await world('200');
    const donations = `/requests/${w.requestId}/items/${w.itemId}/donations`;

    chain.failNext();
    const failed = await post(donations, w.donor, { amount: '150' }).expect(201);
    expect(failed.body.status).toBe('FAILED');
    await expect(chainService.balances(w.donorWallet.address)).resolves.toMatchObject({ trnsk: '200' });
    await expect(prisma.activityLog.count({ where: { action: 'DONATION_FAILED' } })).resolves.toBe(1);

    const item = await request(app.getHttpServer()).get(`${API}/public/events/${w.event.id}`).expect(200);
    expect(item.body.requests[0].items[0].progress).toEqual({ completedQuantity: '0', committedQuantity: '0', pendingQuantity: '0', availableQuantity: '150' });

    // The whole need is still open to a donation.
    await post(donations, w.donor, { amount: '150' }).expect(201);
  });

  it('leaves a donation PENDING when the receipt is late, and the sweep confirms it', async () => {
    const w = await world();
    chain.holdReceipts();
    const pending = await post(`/requests/${w.requestId}/items/${w.itemId}/donations`, w.donor, { amount: '40' }).expect(201);
    expect(pending.body.status).toBe('PENDING');

    // A pending donation is reported as pending, never committed, and holds its share of what is left.
    const view = await request(app.getHttpServer()).get(`${API}/public/events/${w.event.id}`).expect(200);
    expect(view.body.requests[0].items[0].progress).toMatchObject({ completedQuantity: '0', committedQuantity: '0', pendingQuantity: '40', availableQuantity: '110' });
    // Nor can a second donor take the share it holds.
    await post(`/requests/${w.requestId}/items/${w.itemId}/donations`, w.donor, { amount: '111' }).expect(409);

    chain.holdReceipts(false);
    await app.get(DonationService).sweep(new Date(Date.now() + 10 * 60_000));
    const settled = await request(app.getHttpServer()).get(`${API}/donations/${pending.body.id}`).set('Cookie', w.donor.cookie).expect(200);
    expect(settled.body.status).toBe('CONFIRMED');
  });

  // 6.
  it('never lets two donations at once exceed what the item still needs', async () => {
    const w = await world('100');
    const second = await person('second');
    await fund(second, '100');
    const donations = `/requests/${w.requestId}/items/${w.itemId}/donations`;

    const results = await Promise.all([post(donations, w.donor, { amount: '100' }), post(donations, second, { amount: '100' })]);
    expect(results.map((r) => r.status).sort((a, b) => a - b)).toEqual([201, 409]);

    const held = await prisma.donation.aggregate({ where: { itemId: w.itemId, status: { in: ['PENDING', 'CONFIRMED'] } }, _sum: { tokenAmount: true } });
    expect(held._sum.tokenAmount?.toString()).toBe('100');
    await expect(chainService.balances(w.requesterWallet.address)).resolves.toMatchObject({ trnsk: '100' });
  });
});
