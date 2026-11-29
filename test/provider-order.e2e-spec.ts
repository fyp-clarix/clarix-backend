import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { ChainService } from '../src/features/chain/chain.service.js';
import { CHAIN_DRIVER } from '../src/features/chain/chain.types.js';
import { ProviderOrderService } from '../src/features/payment/provider-order/provider-order.service.js';
import { TRANSAK_CLIENT } from '../src/features/payment/transak/transak.types.js';
import { WalletService } from '../src/features/wallet/wallet.service.js';
import type { MembershipRole } from '../src/generated/prisma/enums.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { API, ORIGIN, bootstrapAdmin, createTestApp, login, register, resetDatabase, testAdmin } from './e2e/helpers.js';
import type { FakeChainDriver } from './e2e/fake-chain.driver.js';
import type { FakeTransakClient } from './e2e/fake-transak.client.js';

type Person = { cookie: string; csrfToken: string; accountId: string; email: string };

// S6 checklist tests 4 (organization withdrawal), 7, 8 and 9 (implementation-plan.md), on the fake chain and
// the fake Transak client.
describe('Provider orders (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let chain: FakeChainDriver;
  let transak: FakeTransakClient;
  let chainService: ChainService;
  let wallets: WalletService;
  let service: ProviderOrderService;
  // Every response body, for the privacy check.
  const bodies: unknown[] = [];

  beforeAll(async () => {
    app = await createTestApp();
    prisma = app.get(PrismaService);
    chain = app.get<FakeChainDriver>(CHAIN_DRIVER);
    transak = app.get<FakeTransakClient>(TRANSAK_CLIENT);
    chainService = app.get(ChainService);
    wallets = app.get(WalletService);
    service = app.get(ProviderOrderService);
  });

  beforeEach(async () => {
    await resetDatabase(app);
    chain.reset();
    transak.reset();
    bodies.length = 0;
  });

  afterAll(async () => {
    await app.close();
  });

  async function person(name: string): Promise<Person> {
    const email = `${name}@example.com`;
    const created = await register(app, { email, displayName: name }).expect(201);
    return { accountId: created.body.id as string, email, ...(await login(app, { email })) };
  }

  const post = (path: string, who: Person, body: object = {}) =>
    request(app.getHttpServer())
      .post(`${API}${path}`)
      .set('Cookie', who.cookie)
      .set('Origin', ORIGIN)
      .set('X-CSRF-Token', who.csrfToken)
      .send(body)
      .expect((res) => void bodies.push(res.body));

  // Transak calls this from its servers: no cookie, Origin or CSRF token.
  const webhook = (body: { data: string }) => request(app.getHttpServer()).post(`${API}/webhooks/transak`).send(body);

  async function personalWallet(who: Person, balance = '0') {
    const wallet = (await wallets.findByAccountId(who.accountId))!;
    if (balance !== '0') chain.fund(wallet.address, chainService.toUnits(balance));
    return wallet;
  }

  async function organization(name: string, members: [Person, MembershipRole][], balance = '0') {
    const org = await prisma.organization.create({
      data: {
        applicantId: members[0][0].accountId, name, type: 'NGO', verificationStatus: 'VERIFIED',
        wallet: { create: wallets.toStoredWallet(wallets.generateWallet()) },
      },
      select: { id: true, wallet: { select: { id: true, address: true } } },
    });
    for (const [who, role] of members) await prisma.organizationMembership.create({ data: { organizationId: org.id, accountId: who.accountId, role } });
    if (balance !== '0') chain.fund(org.wallet!.address, chainService.toUnits(balance));
    return { id: org.id, wallet: org.wallet! };
  }

  const order = (id: string) => prisma.providerOrder.findUniqueOrThrow({ where: { id } });
  const updates = (id: string) => prisma.activityLog.count({ where: { subjectId: id, action: 'PROVIDER_ORDER_UPDATED' } });
  const depositAddress = '0x' + 'ab'.repeat(20);

  describe('on-ramp', () => {
    it('opens a buy widget for the member’s own wallet and refuses the admin', async () => {
      const member = await person('member');
      const wallet = await personalWallet(member);

      const res = await post('/wallets/me/on-ramp', member, { fiatAmount: '100' }).expect(201);
      expect(res.body).toMatchObject({
        order: { purpose: 'ON_RAMP', mode: 'SANDBOX', status: 'PENDING', fiatAmount: '100.00', fiatCurrency: 'MYR', tokenAmount: null },
        widgetUrl: expect.stringMatching(/^https:\/\//),
      });
      expect(new Date(res.body.widgetUrlExpiresAt).getTime()).toBeGreaterThan(Date.now());
      expect(transak.widgetRequests).toEqual([
        { product: 'BUY', partnerOrderId: res.body.order.id, walletAddress: wallet.address, fiatCurrency: 'MYR', fiatAmount: '100', userIp: expect.any(String) },
      ]);
      await post('/wallets/me/on-ramp', member, { fiatAmount: '0' }).expect(400);
      await post('/wallets/me/on-ramp', member, { fiatAmount: '1.005' }).expect(400);

      await bootstrapAdmin(app).expect(201);
      const admin = { accountId: '', email: testAdmin.email, ...(await login(app, testAdmin)) };
      await post('/wallets/me/on-ramp', admin, { fiatAmount: '100' }).expect(403);
    });

    // 7.
    it('webhook: refuses a bad signature, confirms a verified delivery once even when replayed, ignores unknown orders', async () => {
      const member = await person('member');
      const wallet = await personalWallet(member);
      const { body } = await post('/wallets/me/on-ramp', member, { fiatAmount: '100' }).expect(201);
      const orderId = body.order.id as string;

      // Transak's order before delivery: linked, still PENDING.
      const created = transak.setOrder({ id: 'tk-buy', partnerOrderId: orderId, isBuyOrSell: 'BUY', status: 'AWAITING_PAYMENT_FROM_USER' });
      await webhook(transak.webhook('ORDER_CREATED', created)).expect(200);
      await expect(order(orderId)).resolves.toMatchObject({ status: 'PENDING', externalOrderRef: 'tk-buy', providerStatus: 'AWAITING_PAYMENT_FROM_USER' });

      // Transak delivers 99.5 TRNSK although its quote said 100: the chain's amount is recorded.
      const hash = chain.deliver(wallet.address, chainService.toUnits('99.5'));
      const completed = transak.setOrder({ id: 'tk-buy', isBuyOrSell: 'BUY', status: 'COMPLETED', cryptoAmount: '100', transactionHash: hash });

      await webhook(transak.webhook('ORDER_COMPLETED', completed, 'not-the-access-token')).expect(401);
      await webhook({ data: 'not-a-jwt' }).expect(401);
      await expect(order(orderId)).resolves.toMatchObject({ status: 'PENDING' });

      await webhook(transak.webhook('ORDER_COMPLETED', completed)).expect(200);
      await webhook(transak.webhook('ORDER_COMPLETED', completed)).expect(200);
      const confirmed = await order(orderId);
      expect(confirmed).toMatchObject({ status: 'CONFIRMED', providerStatus: 'COMPLETED' });
      expect(confirmed.tokenAmount?.toString()).toBe('99.5');
      expect(confirmed.deliveryTxHash).toBe(hash.toLowerCase());
      await expect(updates(orderId)).resolves.toBe(1);
      // The buyer's own wallet links Transak's delivery transaction.
      const mine = await request(app.getHttpServer()).get(`${API}/wallets/me`).set('Cookie', member.cookie).expect(200);
      expect(mine.body.providerOrders).toMatchObject([{ id: orderId, status: 'CONFIRMED', tokenAmount: '99.5', deliveryTxHash: hash.toLowerCase(), depositTxHash: null }]);

      // Orders we never created: answered 200, nothing stored.
      const stranger = transak.setOrder({ id: 'tk-unknown', partnerOrderId: randomUUID(), isBuyOrSell: 'BUY', status: 'COMPLETED' });
      await webhook(transak.webhook('ORDER_COMPLETED', stranger)).expect(200);
      const notOurs = transak.setOrder({ id: 'tk-other', partnerOrderId: 'their-own-id', isBuyOrSell: 'BUY', status: 'COMPLETED' });
      await webhook(transak.webhook('ORDER_COMPLETED', notOurs)).expect(200);
      await expect(prisma.providerOrder.count({ where: { externalOrderRef: { in: ['tk-unknown', 'tk-other'] } } })).resolves.toBe(0);
    });

    it('keeps a completed on-ramp PENDING until its TRNSK is seen in this wallet', async () => {
      const member = await person('member');
      const other = await person('other');
      const { body } = await post('/wallets/me/on-ramp', member, { fiatAmount: '50' }).expect(201);

      // The delivery went to someone else's wallet.
      const elsewhere = chain.deliver((await personalWallet(other)).address, chainService.toUnits('50'));
      const remote = transak.setOrder({ id: 'tk-buy', partnerOrderId: body.order.id, isBuyOrSell: 'BUY', status: 'COMPLETED', transactionHash: elsewhere });
      await webhook(transak.webhook('ORDER_COMPLETED', remote)).expect(200);
      await expect(order(body.order.id)).resolves.toMatchObject({ status: 'PENDING', providerStatus: 'COMPLETED', deliveryTxHash: null });

      // A webhook for a sell order can't settle a buy.
      transak.setOrder({ id: 'tk-sell', partnerOrderId: body.order.id, isBuyOrSell: 'SELL', status: 'COMPLETED' });
      await service.refresh(body.order.id, 'tk-sell');
      await expect(order(body.order.id)).resolves.toMatchObject({ status: 'PENDING', externalOrderRef: 'tk-buy' });
    });

    it('sweep: catches a missed webhook, maps failures, and cancels an on-ramp never started within the hour', async () => {
      const member = await person('member');
      const wallet = await personalWallet(member);
      const missed = (await post('/wallets/me/on-ramp', member, { fiatAmount: '20' }).expect(201)).body.order.id as string;
      const refunded = (await post('/wallets/me/on-ramp', member, { fiatAmount: '30' }).expect(201)).body.order.id as string;
      const abandoned = (await post('/wallets/me/on-ramp', member, { fiatAmount: '40' }).expect(201)).body.order.id as string;

      // Both were linked by an early webhook; their final webhooks never arrived.
      for (const [id, ref] of [[missed, 'tk-1'], [refunded, 'tk-2']]) {
        await webhook(transak.webhook('ORDER_CREATED', transak.setOrder({ id: ref, partnerOrderId: id, isBuyOrSell: 'BUY', status: 'PROCESSING' }))).expect(200);
      }
      transak.setOrder({ id: 'tk-1', isBuyOrSell: 'BUY', status: 'COMPLETED', transactionHash: chain.deliver(wallet.address, chainService.toUnits('20')) });
      transak.setOrder({ id: 'tk-2', isBuyOrSell: 'BUY', status: 'REFUNDED' });

      await service.sweep(new Date());
      await expect(order(missed)).resolves.toMatchObject({ status: 'CONFIRMED' });
      await expect(order(refunded)).resolves.toMatchObject({ status: 'FAILED', providerStatus: 'REFUNDED' });
      await expect(order(abandoned)).resolves.toMatchObject({ status: 'PENDING' });

      await service.sweep(new Date(Date.now() + 61 * 60_000));
      await expect(order(abandoned)).resolves.toMatchObject({ status: 'CANCELLED', externalOrderRef: null });
    });
  });

  it('sweep: never asks Transak about simulated orders, such as the demo seed’s', async () => {
    const member = await person('member');
    const wallet = await personalWallet(member);
    const simulated = { accountId: member.accountId, walletId: wallet.id, mode: 'SIMULATED_FALLBACK' as const, provider: 'simulation', fiatCurrency: 'MYR' };
    const offRamp = await prisma.providerOrder.create({ data: { ...simulated, purpose: 'OFF_RAMP', externalOrderRef: 'seed-off-ramp-1', providerStatus: 'AWAITING_PAYMENT_FROM_USER', tokenAmount: '200' } });
    const onRamp = await prisma.providerOrder.create({ data: { ...simulated, purpose: 'ON_RAMP', fiatAmount: '50', createdAt: new Date(Date.now() - 2 * 60 * 60_000) } });

    await service.sweep(new Date(Date.now() + 61 * 60_000));
    expect(transak.lookups).toEqual([]);
    await expect(order(offRamp.id)).resolves.toMatchObject({ status: 'PENDING', providerStatus: 'AWAITING_PAYMENT_FROM_USER' });
    await expect(order(onRamp.id)).resolves.toMatchObject({ status: 'PENDING' });
  });

  describe('off-ramp', () => {
    // Starts an off-ramp and has Transak report its deposit address, as after the user enters bank details.
    async function readyOffRamp(path: string, who: Person, tokenAmount: string, ref: string) {
      const { body } = await post(path, who, { tokenAmount }).expect(201);
      const remote = transak.setOrder({ id: ref, partnerOrderId: body.order.id, isBuyOrSell: 'SELL', status: 'AWAITING_PAYMENT_FROM_USER', walletAddress: depositAddress, fiatAmount: '160.555' });
      await webhook(transak.webhook('ORDER_CREATED', remote)).expect(200);
      return body.order.id as string;
    }

    it('opens a sell widget for what the wallet holds; the payout quote and deposit address come from Transak', async () => {
      const member = await person('member');
      const wallet = await personalWallet(member, '50');

      await post('/wallets/me/off-ramp', member, { tokenAmount: '50.000000000000000001' }).expect(409);
      const { body } = await post('/wallets/me/off-ramp', member, { tokenAmount: '40' }).expect(201);
      expect(body.order).toMatchObject({ purpose: 'OFF_RAMP', status: 'PENDING', fiatAmount: null, tokenAmount: '40' });
      expect(transak.widgetRequests.at(-1)).toEqual({
        product: 'SELL', partnerOrderId: body.order.id, walletAddress: wallet.address, fiatCurrency: 'MYR', cryptoAmount: '40', userIp: expect.any(String),
      });

      // Transak echoing our own wallet back is never taken as the deposit address.
      const echoed = transak.setOrder({ id: 'tk-sell', partnerOrderId: body.order.id, isBuyOrSell: 'SELL', status: 'AWAITING_PAYMENT_FROM_USER', walletAddress: wallet.address });
      await webhook(transak.webhook('ORDER_CREATED', echoed)).expect(200);
      await expect(order(body.order.id)).resolves.toMatchObject({ depositAddress: null });

      const ready = transak.setOrder({ id: 'tk-sell', isBuyOrSell: 'SELL', status: 'AWAITING_PAYMENT_FROM_USER', walletAddress: depositAddress, fiatAmount: '160.555' });
      await webhook(transak.webhook('ORDER_CREATED', ready)).expect(200);
      const stored = await order(body.order.id);
      expect(stored.depositAddress).toBe(depositAddress);
      expect(stored.fiatAmount?.toFixed(2)).toBe('160.56');
    });

    // 8.
    it('sends the deposit exactly once, only for the wallet’s owner, then confirms on the payout', async () => {
      const owner = await person('owner');
      const other = await person('other');
      const wallet = await personalWallet(owner, '100');

      const started = (await post('/wallets/me/off-ramp', owner, { tokenAmount: '10' }).expect(201)).body.order;
      expect(started.depositReady).toBe(false);
      const notReady = started.id as string;
      await post(`/provider-orders/${notReady}/deposit`, owner).expect(409); // no deposit address yet

      const orderId = await readyOffRamp('/wallets/me/off-ramp', owner, '40', 'tk-sell');
      // The wallet page learns the order is ready to send, without being given the deposit address.
      const myOrders = async () => (await request(app.getHttpServer()).get(`${API}/wallets/me`).set('Cookie', owner.cookie).expect(200)).body.providerOrders as { id: string; depositReady: boolean }[];
      const before = await myOrders();
      expect(before.find((o) => o.id === orderId)?.depositReady).toBe(true);
      expect(before.find((o) => o.id === notReady)?.depositReady).toBe(false);
      expect(JSON.stringify(before)).not.toContain(depositAddress);
      await post(`/provider-orders/${orderId}/deposit`, other).expect(404);
      await post(`/provider-orders/${randomUUID()}/deposit`, owner).expect(404);

      // A double click: both requests at once, one transfer.
      const results = await Promise.all([post(`/provider-orders/${orderId}/deposit`, owner), post(`/provider-orders/${orderId}/deposit`, owner)]);
      expect(results.map((r) => r.status).sort((a, b) => a - b)).toEqual([201, 409]);
      const sent = results.find((r) => r.status === 201)!.body;
      expect(sent).toMatchObject({ id: orderId, status: 'PENDING', depositTxHash: expect.stringMatching(/^0x[0-9a-f]{64}$/), depositReady: false });
      await post(`/provider-orders/${orderId}/deposit`, owner).expect(409);

      await expect(chainService.balances(depositAddress)).resolves.toMatchObject({ trnsk: '40' });
      await expect(chainService.balances(wallet.address)).resolves.toMatchObject({ trnsk: '60' });
      await expect(prisma.activityLog.count({ where: { subjectId: orderId, action: 'OFF_RAMP_DEPOSIT_SENT' } })).resolves.toBe(1);

      transak.setOrder({ id: 'tk-sell', isBuyOrSell: 'SELL', status: 'COMPLETED' });
      await service.sweep(new Date());
      await expect(order(orderId)).resolves.toMatchObject({ status: 'CONFIRMED' });
      await post(`/provider-orders/${orderId}/deposit`, owner).expect(409);
    });

    it('gives the deposit back to the user when signing fails before anything is sent', async () => {
      const owner = await person('owner');
      const wallet = await personalWallet(owner, '40');
      const orderId = await readyOffRamp('/wallets/me/off-ramp', owner, '40', 'tk-sell');

      // The wallet was emptied by a donation meanwhile: refused, nothing sent, the claim released.
      const elsewhere = await personalWallet(await person('elsewhere'));
      await wallets.sendFrom(wallet.id, elsewhere.address, '40');
      await post(`/provider-orders/${orderId}/deposit`, owner).expect(409);
      await expect(order(orderId)).resolves.toMatchObject({ depositStartedAt: null, depositTxHash: null });

      chain.fund(wallet.address, chainService.toUnits('40'));
      await post(`/provider-orders/${orderId}/deposit`, owner).expect(201);
    });

    // 4 (withdrawal) and 8 (organization roles).
    it('lets the organization’s ORG_ADMINs and LEAD_COORDINATORs withdraw, and refuses other roles and organizations', async () => {
      const admin = await person('admin');
      const lead = await person('lead');
      const coordinator = await person('coordinator');
      const staff = await person('staff');
      const outsider = await person('outsider');
      const org = await organization('Relief Org', [[admin, 'ORG_ADMIN'], [lead, 'LEAD_COORDINATOR'], [coordinator, 'COORDINATOR'], [staff, 'STAFF']], '300');
      const other = await organization('Other Org', [[outsider, 'ORG_ADMIN']]);
      const offRamp = `/organizations/${org.id}/wallet/off-ramp`;

      for (const refused of [coordinator, staff, outsider]) await post(offRamp, refused, { tokenAmount: '10' }).expect(403);
      await post(`/organizations/${other.id}/wallet/off-ramp`, admin, { tokenAmount: '10' }).expect(403);
      await post(offRamp, admin, { tokenAmount: '301' }).expect(409);

      // The lead starts it; the admin may send its deposit; nobody else may.
      const orderId = await readyOffRamp(offRamp, lead, '120', 'tk-org');
      expect(transak.widgetRequests.at(-1)).toMatchObject({ product: 'SELL', walletAddress: org.wallet.address, cryptoAmount: '120' });
      for (const refused of [coordinator, staff, outsider]) await post(`/provider-orders/${orderId}/deposit`, refused).expect(404);
      await post(`/provider-orders/${orderId}/deposit`, admin).expect(201);
      await expect(chainService.balances(org.wallet.address)).resolves.toMatchObject({ trnsk: '180' });

      // The personal route never reaches the organization's wallet.
      await post('/wallets/me/off-ramp', lead, { tokenAmount: '10' }).expect(409);
    });
  });

  // 9.
  it('keeps keys, emails and bank details out of responses, activity logs, provider orders and Transak requests', async () => {
    const owner = await person('owner');
    const admin = await person('orgadmin');
    const wallet = await personalWallet(owner, '100');
    const org = await organization('Relief Org', [[admin, 'ORG_ADMIN']], '100');

    const onRamp = (await post('/wallets/me/on-ramp', owner, { fiatAmount: '100' }).expect(201)).body.order.id as string;
    // Transak's report carries the user's details; none of it may be stored.
    const leaky = transak.setOrder({ id: 'tk-buy', partnerOrderId: onRamp, isBuyOrSell: 'BUY', status: 'COMPLETED', transactionHash: chain.deliver(wallet.address, chainService.toUnits('100')) });
    await webhook(transak.webhook('ORDER_COMPLETED', { ...leaky, email: owner.email, bankAccount: 'GB00SYNTH0000000000', userKycName: 'Synthetic Person' } as typeof leaky)).expect(200);

    const personalSell = await post('/wallets/me/off-ramp', owner, { tokenAmount: '30' }).expect(201);
    const orgSell = await post(`/organizations/${org.id}/wallet/off-ramp`, admin, { tokenAmount: '30' }).expect(201);
    for (const [id, ref] of [[personalSell.body.order.id, 'tk-s1'], [orgSell.body.order.id, 'tk-s2']]) {
      await webhook(transak.webhook('ORDER_CREATED', transak.setOrder({ id: ref, partnerOrderId: id, isBuyOrSell: 'SELL', status: 'AWAITING_PAYMENT_FROM_USER', walletAddress: depositAddress }))).expect(200);
    }
    await post(`/provider-orders/${personalSell.body.order.id}/deposit`, owner).expect(201);
    await post(`/provider-orders/${orgSell.body.order.id}/deposit`, admin).expect(201);
    bodies.push((await request(app.getHttpServer()).get(`${API}/wallets/me`).set('Cookie', owner.cookie).expect(200)).body);
    bodies.push((await request(app.getHttpServer()).get(`${API}/organizations/${org.id}/wallet`).set('Cookie', admin.cookie).expect(200)).body);

    const forbidden = [owner.email, admin.email, 'GB00SYNTH', 'Synthetic Person', /encrypted|privateKey|keyVersion|bankAccount|iban/i];
    const logs = await prisma.activityLog.findMany({ where: { subjectType: 'ProviderOrder' } });
    const orders = await prisma.providerOrder.findMany();
    expect(logs.length).toBeGreaterThan(0);
    for (const [where, value] of [['responses', bodies], ['activity logs', logs], ['provider orders', orders], ['Transak requests', transak.widgetRequests]] as const) {
      const text = JSON.stringify(value);
      for (const needle of forbidden) {
        if (typeof needle === 'string') expect(text, `${where} contain ${needle}`).not.toContain(needle);
        else expect(text, `${where} match ${needle}`).not.toMatch(needle);
      }
    }
    // Deposit addresses are on-chain anyway, but the activity log keeps only amounts and hashes.
    expect(JSON.stringify(logs)).not.toContain(depositAddress);
    expect(JSON.stringify(logs)).not.toContain(wallet.address.toLowerCase());
    // Transak is told only these fields: no email, name or account id.
    for (const sent of transak.widgetRequests) {
      expect(Object.keys(sent).sort()).toEqual(expect.arrayContaining(['fiatCurrency', 'partnerOrderId', 'product', 'userIp', 'walletAddress']));
      expect(Object.keys(sent).every((key) => ['product', 'partnerOrderId', 'walletAddress', 'fiatCurrency', 'fiatAmount', 'cryptoAmount', 'userIp'].includes(key))).toBe(true);
    }
  });
});
