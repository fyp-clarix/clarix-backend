import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { ChainService } from '../src/features/chain/chain.service.js';
import { CHAIN_DRIVER } from '../src/features/chain/chain.types.js';
import { ProviderOrderService } from '../src/features/payment/provider-order/provider-order.service.js';
import { TRANSAK_CLIENT } from '../src/features/payment/transak/transak.types.js';
import { WalletService } from '../src/features/wallet/wallet.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { API, ORIGIN, createTestApp, login, register, resetDatabase, seeded } from './e2e/helpers.js';
import type { FakeChainDriver } from './e2e/fake-chain.driver.js';
import type { FakeTransakClient } from './e2e/fake-transak.client.js';

type Person = { cookie: string; csrfToken: string; accountId: string };

// S7 checklist test 7: the public money trail lists confirmed donations and recipients' cash-out deposits with their
// hashes, and omits on-ramps, pending or failed donations, donors' own cash-outs and donor identities.
describe('Money trail (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let chain: FakeChainDriver;
  let transak: FakeTransakClient;
  let chainService: ChainService;
  let wallets: WalletService;
  let providerOrders: ProviderOrderService;

  beforeAll(async () => {
    app = await createTestApp();
    prisma = app.get(PrismaService);
    chain = app.get<FakeChainDriver>(CHAIN_DRIVER);
    transak = app.get<FakeTransakClient>(TRANSAK_CLIENT);
    chainService = app.get(ChainService);
    wallets = app.get(WalletService);
    providerOrders = app.get(ProviderOrderService);
  });

  beforeEach(async () => {
    await resetDatabase(app);
    chain.reset();
    transak.reset();
  });

  afterAll(async () => {
    await app.close();
  });

  async function person(name: string): Promise<Person> {
    const email = `${name}@example.com`;
    const created = await register(app, { email, displayName: name }).expect(201);
    return { accountId: created.body.id as string, ...(await login(app, { email })) };
  }

  const post = (path: string, who: Person, body: object = {}) =>
    request(app.getHttpServer()).post(`${API}${path}`).set('Cookie', who.cookie).set('Origin', ORIGIN).set('X-CSRF-Token', who.csrfToken).send(body);
  const trail = (query = '') => request(app.getHttpServer()).get(`${API}/public/money-trail${query}`).expect(200);

  // Starts an off-ramp; its deposit goes out once Transak reports the address, as after the user entered bank details.
  async function cashOut(who: Person, tokenAmount: string, ref: string) {
    const { body } = await post('/wallets/me/off-ramp', who, { tokenAmount }).expect(201);
    const remote = transak.setOrder({ id: ref, partnerOrderId: body.order.id, isBuyOrSell: 'SELL', status: 'AWAITING_PAYMENT_FROM_USER', walletAddress: `0x${ref.slice(-1).repeat(40)}`, cryptoAmount: tokenAmount, fiatAmount: '200.5' });
    await request(app.getHttpServer()).post(`${API}/webhooks/transak`).send(transak.webhook('ORDER_CREATED', remote)).expect(200);
    await providerOrders.depositsSent();
    return body.order.id as string;
  }

  it('shows confirmed donations and recipients’ cash-outs, and nothing about donors', async () => {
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
    const donations = `/requests/${created.body.id}/items/${created.body.items[0].id}/donations`;
    const donorWallet = (await wallets.findByAccountId(donor.accountId))!;
    // The donor's on-ramp: delivered and confirmed, but private.
    const onRamp = await post('/wallets/me/on-ramp', donor, { fiatAmount: '500' }).expect(201);
    const delivered = transak.setOrder({ id: 'tk-buy', partnerOrderId: onRamp.body.order.id, isBuyOrSell: 'BUY', status: 'COMPLETED', transactionHash: chain.deliver(donorWallet.address, chainService.toUnits('300')) });
    await request(app.getHttpServer()).post(`${API}/webhooks/transak`).send(transak.webhook('ORDER_COMPLETED', delivered)).expect(200);

    const confirmed = await post(donations, donor, { amount: '100' }).expect(201);
    chain.failNext();
    expect((await post(donations, donor, { amount: '10' }).expect(201)).body.status).toBe('FAILED');
    chain.holdReceipts();
    expect((await post(donations, donor, { amount: '5' }).expect(201)).body.status).toBe('PENDING');
    chain.holdReceipts(false);

    // The recipient cashes out part of what it received; the donor cashes out its own TRNSK (private).
    const recipientCashOut = await cashOut(requester, '60', 'tk-r1');
    await cashOut(donor, '20', 'tk-d2');
    // A recipient's off-ramp whose deposit was never sent is not money that moved.
    await post('/wallets/me/off-ramp', requester, { tokenAmount: '10' }).expect(201);

    const res = await trail();
    expect(res.body.total).toBe(2);
    expect(res.body.items.map((e: { kind: string }) => e.kind).sort()).toEqual(['CASH_OUT', 'DONATION']);
    const donation = res.body.items.find((e: { kind: string }) => e.kind === 'DONATION');
    const out = res.body.items.find((e: { kind: string }) => e.kind === 'CASH_OUT');
    expect(donation).toMatchObject({
      id: confirmed.body.id, tokenAmount: '100', network: 'SEPOLIA', chainTxHash: confirmed.body.chainTxHash,
      item: { id: created.body.items[0].id }, request: { id: created.body.id, title: 'Cooking fuel' }, event: { id: event.id },
      recipient: { type: 'MEMBER' }, activityId: expect.any(String),
    });
    expect(out).toMatchObject({
      id: recipientCashOut, tokenAmount: '60', depositTxHash: expect.stringMatching(/^0x[0-9a-f]{64}$/), sender: { type: 'MEMBER' },
      status: 'PENDING', providerStatus: 'AWAITING_PAYMENT_FROM_USER', fiatAmount: '200.50', fiatCurrency: 'MYR', payoutEvidence: 'PROVIDER_REPORTED_SIMULATED',
    });

    // The donation links to its activity-log entry's anchor proof (public once anchored; listed now with anchor null).
    const proof = await request(app.getHttpServer()).get(`${API}/public/audit/activities/${donation.activityId}`).expect(200);
    expect(proof.body.record).toMatchObject({ action: 'DONATION_CONFIRMED', subjectId: confirmed.body.id });

    // Never the donor, the on-ramp or the delivery, nor anyone's account or email.
    const text = JSON.stringify(res.body);
    for (const needle of [donor.accountId, requester.accountId, 'donor@example.com', 'requester@example.com', donorWallet.address, delivered.transactionHash!, onRamp.body.order.id]) {
      expect(text).not.toContain(needle);
    }

    // Paging keeps the newest-first order across both kinds.
    const first = await trail('?limit=1');
    const second = await trail('?limit=1&offset=1');
    expect([first.body.items[0].id, second.body.items[0].id]).toEqual(res.body.items.map((e: { id: string }) => e.id));
  });
});
