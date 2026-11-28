import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { ChainService } from '../src/features/chain/chain.service.js';
import { CHAIN_DRIVER } from '../src/features/chain/chain.types.js';
import { DonationService } from '../src/features/donation/donation.service.js';
import { WalletService } from '../src/features/wallet/wallet.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { API, ORIGIN, bootstrapAdmin, createTestApp, login, register, resetDatabase, seeded, testAdmin } from './e2e/helpers.js';
import type { FakeChainDriver } from './e2e/fake-chain.driver.js';

type Person = { cookie: string; csrfToken: string; accountId: string };

// Smoke checks for the donate path; the nine S6 checklist tests come with step 8.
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

  // A member asks for 150 TRNSK in an active event; the donor holds `balance` TRNSK.
  async function world(balance = '500') {
    const creator = await person('creator');
    const requester = await person('requester');
    const donor = await person('donor');
    const lead = await prisma.organization.create({ data: { applicantId: creator.accountId, name: 'Lead Org', type: 'NGO', verificationStatus: 'VERIFIED' } });
    const event = await prisma.event.create({ data: { createdById: creator.accountId, title: 'Simulated flood relief', status: 'ACTIVE' } });
    await prisma.eventParticipation.create({ data: { eventId: event.id, organizationId: lead.id, invitedById: creator.accountId, role: 'LEAD', status: 'ACTIVE', acceptedAt: new Date() } });
    const monetary = (await prisma.resourceCategory.findUniqueOrThrow({ where: { code: 'MONETARY' } })).id;
    const created = await post(`/events/${event.id}/requests`, requester, {
      title: 'Cooking fuel', description: 'Synthetic request.', locationId: seeded.bukitJalil,
      items: [{ categoryId: monetary, description: 'Funds for cooking fuel', targetQuantity: '150', unit: 'TRNSK' }],
    }).expect(201);
    const donorWallet = (await wallets.findByAccountId(donor.accountId))!;
    const requesterWallet = (await wallets.findByAccountId(requester.accountId))!;
    chain.fund(donorWallet.address, chainService.toUnits(balance));
    return { event, requester, donor, donorWallet, requesterWallet, requestId: created.body.id as string, itemId: created.body.items[0].id as string };
  }

  it('confirms a donation, moves the tokens and shows a public receipt; filling the target meets the request', async () => {
    const w = await world();
    const donations = `/requests/${w.requestId}/items/${w.itemId}/donations`;

    const first = await post(donations, w.donor, { amount: '100' }).expect(201);
    expect(first.body).toMatchObject({ status: 'CONFIRMED', tokenAmount: '100', network: 'SEPOLIA', recipient: { type: 'MEMBER' }, chainTxHash: expect.stringMatching(/^0x/) });
    await expect(chainService.balances(w.requesterWallet.address)).resolves.toMatchObject({ trnsk: '100' });

    await post(donations, w.donor, { amount: '51' }).expect(409); // only 50 still needed
    await post(donations, w.donor, { amount: '50' }).expect(201);

    const item = await prisma.requestItem.findUniqueOrThrow({ where: { id: w.itemId } });
    expect(item.status).toBe('TARGET_MET');
    await expect(prisma.aidRequest.findUniqueOrThrow({ where: { id: w.requestId } })).resolves.toMatchObject({ status: 'TARGET_MET' });

    const publicView = await request(app.getHttpServer()).get(`${API}/public/events/${w.event.id}`).expect(200);
    const publicItem = publicView.body.requests[0].items[0];
    expect(publicItem.progress).toEqual({ completedQuantity: '150', committedQuantity: '0', availableQuantity: '0' });
    expect(publicItem.receipts.map((r: { tokenAmount: string }) => r.tokenAmount)).toEqual(['50', '100']);
    expect(JSON.stringify(publicView.body)).not.toContain(w.donor.accountId);

    const mine = await request(app.getHttpServer()).get(`${API}/donations/mine`).set('Cookie', w.donor.cookie).expect(200);
    expect(mine.body.total).toBe(2);
  });

  it('refuses the admin, the requester and more than the balance; a revert leaves it FAILED and uncounted', async () => {
    const w = await world('20');
    const donations = `/requests/${w.requestId}/items/${w.itemId}/donations`;
    await bootstrapAdmin(app).expect(201);
    const systemAdmin = { accountId: '', ...(await login(app, testAdmin)) };

    await post(donations, systemAdmin, { amount: '10' }).expect(403);
    await post(donations, w.requester, { amount: '10' }).expect(403);
    await post(donations, w.donor, { amount: '30' }).expect(409);

    chain.failNext();
    const failed = await post(donations, w.donor, { amount: '10' }).expect(201);
    expect(failed.body.status).toBe('FAILED');
    await expect(chainService.balances(w.donorWallet.address)).resolves.toMatchObject({ trnsk: '20' });
    await expect(prisma.activityLog.count({ where: { action: 'DONATION_FAILED' } })).resolves.toBe(1);
  });

  it('leaves a donation PENDING when the receipt is late, and the sweep confirms it', async () => {
    const w = await world();
    chain.holdReceipts();
    const pending = await post(`/requests/${w.requestId}/items/${w.itemId}/donations`, w.donor, { amount: '40' }).expect(201);
    expect(pending.body.status).toBe('PENDING');

    chain.holdReceipts(false);
    await app.get(DonationService).sweep(new Date(Date.now() + 10 * 60_000));
    const settled = await request(app.getHttpServer()).get(`${API}/donations/${pending.body.id}`).set('Cookie', w.donor.cookie).expect(200);
    expect(settled.body.status).toBe('CONFIRMED');
  });
});
