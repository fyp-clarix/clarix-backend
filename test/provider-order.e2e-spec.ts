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

  // The minute-by-minute check, the only way orders move (Transak won't register a webhook for this project).
  const sweep = () => service.sweep(new Date());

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
    it('the check links an order once the user submits it, confirms a verified delivery once, and leaves other orders alone', async () => {
      const member = await person('member');
      const other = await person('other');
      const wallet = await personalWallet(member);
      const { body } = await post('/wallets/me/on-ramp', member, { fiatAmount: '100' }).expect(201);
      const orderId = body.order.id as string;
      const myOrders = async () => (await request(app.getHttpServer()).get(`${API}/wallets/me`).set('Cookie', member.cookie).expect(200)).body.providerOrders as { id: string }[];

      // Not submitted in the widget yet: Transak has no order to find, so nothing changes.
      await sweep();
      expect(transak.searches).toEqual([orderId]);
      await expect(order(orderId)).resolves.toMatchObject({ status: 'PENDING', externalOrderRef: null });

      // Submitted: the check finds it by our partnerOrderId and links it, still PENDING.
      transak.setOrder({ id: 'tk-buy', partnerOrderId: orderId, isBuyOrSell: 'BUY', status: 'AWAITING_PAYMENT_FROM_USER' });
      await sweep();
      await expect(order(orderId)).resolves.toMatchObject({ status: 'PENDING', externalOrderRef: 'tk-buy', providerStatus: 'AWAITING_PAYMENT_FROM_USER' });
      // A top-up is no transaction until it is confirmed: not in the wallet list, but the waiting page can read it.
      expect(await myOrders()).toEqual([]);
      const waiting = await request(app.getHttpServer()).get(`${API}/provider-orders/${orderId}`).set('Cookie', member.cookie).expect(200);
      expect(waiting.body).toMatchObject({ id: orderId, status: 'PENDING', providerStatus: 'AWAITING_PAYMENT_FROM_USER' });
      await request(app.getHttpServer()).get(`${API}/provider-orders/${orderId}`).set('Cookie', other.cookie).expect(404);

      // Transak delivers 99.5 TRNSK although its quote said 100: the chain's amount is recorded, once.
      const hash = chain.deliver(wallet.address, chainService.toUnits('99.5'));
      transak.setOrder({ id: 'tk-buy', isBuyOrSell: 'BUY', status: 'COMPLETED', cryptoAmount: '100', transactionHash: hash });
      await sweep();
      await sweep();
      const confirmed = await order(orderId);
      expect(confirmed).toMatchObject({ status: 'CONFIRMED', providerStatus: 'COMPLETED' });
      expect(confirmed.tokenAmount?.toString()).toBe('99.5');
      expect(confirmed.deliveryTxHash).toBe(hash.toLowerCase());
      await expect(updates(orderId)).resolves.toBe(1);
      // Now it is in the wallet, with Transak's delivery transaction.
      expect(await myOrders()).toMatchObject([{ id: orderId, status: 'CONFIRMED', tokenAmount: '99.5', deliveryTxHash: hash.toLowerCase(), depositTxHash: null }]);

      // Transak orders that aren't ours are never linked to anything.
      transak.setOrder({ id: 'tk-unknown', partnerOrderId: randomUUID(), isBuyOrSell: 'BUY', status: 'COMPLETED' });
      transak.setOrder({ id: 'tk-other', partnerOrderId: 'their-own-id', isBuyOrSell: 'BUY', status: 'COMPLETED' });
      await sweep();
      await expect(prisma.providerOrder.count({ where: { externalOrderRef: { in: ['tk-unknown', 'tk-other'] } } })).resolves.toBe(0);
    });

    it('keeps a completed on-ramp PENDING until its TRNSK is seen in this wallet', async () => {
      const member = await person('member');
      const other = await person('other');
      const { body } = await post('/wallets/me/on-ramp', member, { fiatAmount: '50' }).expect(201);

      // The delivery went to someone else's wallet.
      const elsewhere = chain.deliver((await personalWallet(other)).address, chainService.toUnits('50'));
      transak.setOrder({ id: 'tk-buy', partnerOrderId: body.order.id, isBuyOrSell: 'BUY', status: 'COMPLETED', transactionHash: elsewhere });
      await sweep();
      await expect(order(body.order.id)).resolves.toMatchObject({ status: 'PENDING', providerStatus: 'COMPLETED', deliveryTxHash: null });

      // A sell order can't settle a buy.
      transak.setOrder({ id: 'tk-sell', partnerOrderId: body.order.id, isBuyOrSell: 'SELL', status: 'COMPLETED' });
      await service.refresh(body.order.id, 'tk-sell');
      await expect(order(body.order.id)).resolves.toMatchObject({ status: 'PENDING', externalOrderRef: 'tk-buy' });
    });

    it('sweep: maps failures, and cancels an order Transak never saw within the hour', async () => {
      const member = await person('member');
      const wallet = await personalWallet(member);
      const missed = (await post('/wallets/me/on-ramp', member, { fiatAmount: '20' }).expect(201)).body.order.id as string;
      const refunded = (await post('/wallets/me/on-ramp', member, { fiatAmount: '30' }).expect(201)).body.order.id as string;
      const abandoned = (await post('/wallets/me/on-ramp', member, { fiatAmount: '40' }).expect(201)).body.order.id as string;

      // Both were submitted and linked while processing; the third was never submitted.
      for (const [id, ref] of [[missed, 'tk-1'], [refunded, 'tk-2']]) transak.setOrder({ id: ref, partnerOrderId: id, isBuyOrSell: 'BUY', status: 'PROCESSING' });
      await sweep();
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
    expect(transak.searches).toEqual([]);
    await expect(order(offRamp.id)).resolves.toMatchObject({ status: 'PENDING', providerStatus: 'AWAITING_PAYMENT_FROM_USER' });
    await expect(order(onRamp.id)).resolves.toMatchObject({ status: 'PENDING' });
  });

  describe('off-ramp', () => {
    // Starts an off-ramp and has Transak report its deposit address and the amount it expects, as after the
    // user enters bank details; the next check links it and sends the deposit.
    async function readyOffRamp(path: string, who: Person, tokenAmount: string, ref: string, asked = tokenAmount) {
      const { body } = await post(path, who, { tokenAmount }).expect(201);
      transak.setOrder({ id: ref, partnerOrderId: body.order.id, isBuyOrSell: 'SELL', status: 'AWAITING_PAYMENT_FROM_USER', walletAddress: depositAddress, cryptoAmount: asked, fiatAmount: '160.555' });
      await sweep();
      return body.order.id as string;
    }
    const deposits = (orderId: string) => prisma.activityLog.findMany({ where: { subjectId: orderId, action: 'OFF_RAMP_DEPOSIT_SENT' } });

    it('opens a sell widget for what the wallet holds; the payout quote and deposit address come from Transak', async () => {
      const member = await person('member');
      const wallet = await personalWallet(member, '50');

      await post('/wallets/me/off-ramp', member, { tokenAmount: '50.000000000000000001' }).expect(409);
      const { body } = await post('/wallets/me/off-ramp', member, { tokenAmount: '40' }).expect(201);
      expect(body.order).toMatchObject({ purpose: 'OFF_RAMP', status: 'PENDING', fiatAmount: null, tokenAmount: '40' });
      expect(body.order).not.toHaveProperty('depositReady');
      expect(transak.widgetRequests.at(-1)).toEqual({
        product: 'SELL', partnerOrderId: body.order.id, walletAddress: wallet.address, fiatCurrency: 'MYR', cryptoAmount: '40', userIp: expect.any(String),
      });

      // Transak echoing our own wallet back is never taken as the deposit address.
      transak.setOrder({ id: 'tk-sell', partnerOrderId: body.order.id, isBuyOrSell: 'SELL', status: 'AWAITING_PAYMENT_FROM_USER', walletAddress: wallet.address, cryptoAmount: '40' });
      await sweep();
      await expect(order(body.order.id)).resolves.toMatchObject({ depositAddress: null, depositTxHash: null });

      // An address without the amount Transak expects: kept, but nothing is sent yet.
      transak.setOrder({ id: 'tk-sell', isBuyOrSell: 'SELL', status: 'AWAITING_PAYMENT_FROM_USER', walletAddress: depositAddress, cryptoAmount: null, fiatAmount: '160.555' });
      await sweep();
      const stored = await order(body.order.id);
      expect(stored).toMatchObject({ depositAddress, depositTxHash: null });
      expect(stored.fiatAmount?.toFixed(2)).toBe('160.56');
      await expect(chainService.balances(wallet.address)).resolves.toMatchObject({ trnsk: '50' });
    });

    // 8.
    it('sends the confirmed amount to Transak by itself, exactly once, then confirms on the payout', async () => {
      const owner = await person('owner');
      const wallet = await personalWallet(owner, '100');
      const { body } = await post('/wallets/me/off-ramp', owner, { tokenAmount: '40' }).expect(201);
      const orderId = body.order.id as string;

      // Two checks at once (two backend instances, say): one transfer.
      transak.setOrder({ id: 'tk-sell', partnerOrderId: orderId, isBuyOrSell: 'SELL', status: 'AWAITING_PAYMENT_FROM_USER', walletAddress: depositAddress, cryptoAmount: '40.0' });
      await Promise.all([sweep(), sweep(), sweep()]);
      await sweep();

      await expect(chainService.balances(depositAddress)).resolves.toMatchObject({ trnsk: '40' });
      await expect(chainService.balances(wallet.address)).resolves.toMatchObject({ trnsk: '60' });
      const logged = await deposits(orderId);
      expect(logged).toHaveLength(1);
      // The account that confirmed the withdrawal is the one who authorised the transfer.
      expect(logged[0].actorId).toBe(owner.accountId);

      // Not a transaction until paid out: the waiting page reads the order itself, with the deposit's hash.
      const myOrders = async () => (await request(app.getHttpServer()).get(`${API}/wallets/me`).set('Cookie', owner.cookie).expect(200)).body.providerOrders as { id: string }[];
      expect(await myOrders()).toEqual([]);
      const waiting = await request(app.getHttpServer()).get(`${API}/provider-orders/${orderId}`).set('Cookie', owner.cookie).expect(200);
      expect(waiting.body).toMatchObject({ status: 'PENDING', depositTxHash: expect.stringMatching(/^0x[0-9a-f]{64}$/) });
      expect(JSON.stringify(waiting.body)).not.toContain(depositAddress);
      // The manual route is gone.
      await post(`/provider-orders/${orderId}/deposit`, owner).expect(404);

      transak.setOrder({ id: 'tk-sell', isBuyOrSell: 'SELL', status: 'COMPLETED' });
      await service.sweep(new Date());
      await expect(order(orderId)).resolves.toMatchObject({ status: 'CONFIRMED' });
      await expect(deposits(orderId)).resolves.toHaveLength(1);
      // Paid out: now it is in the wallet, never with the address.
      const listed = await myOrders();
      expect(listed).toMatchObject([{ id: orderId, status: 'CONFIRMED' }]);
      expect(JSON.stringify(listed)).not.toContain(depositAddress);
    });

    it('refuses an amount other than the one confirmed, and fails the order when the wallet can’t cover it', async () => {
      const owner = await person('owner');
      const wallet = await personalWallet(owner, '100');

      const asksMore = await readyOffRamp('/wallets/me/off-ramp', owner, '40', 'tk-more', '41');
      await expect(order(asksMore)).resolves.toMatchObject({ status: 'FAILED', depositStartedAt: null, depositTxHash: null });

      // The wallet was emptied by a donation after the withdrawal started: nothing sent, the order failed.
      const { body } = await post('/wallets/me/off-ramp', owner, { tokenAmount: '30' }).expect(201);
      const elsewhere = await personalWallet(await person('elsewhere'));
      await wallets.sendFrom(wallet.id, elsewhere.address, '100');
      transak.setOrder({ id: 'tk-empty', partnerOrderId: body.order.id, isBuyOrSell: 'SELL', status: 'AWAITING_PAYMENT_FROM_USER', walletAddress: depositAddress, cryptoAmount: '30' });
      await sweep();
      await expect(order(body.order.id)).resolves.toMatchObject({ status: 'FAILED', depositStartedAt: null, depositTxHash: null });
      await expect(chainService.balances(depositAddress)).resolves.toMatchObject({ trnsk: '0' });
      await expect(prisma.activityLog.count({ where: { action: 'OFF_RAMP_DEPOSIT_SENT' } })).resolves.toBe(0);
    });

    it('retries the deposit on the next sweep when Sepolia is unreachable', async () => {
      const owner = await person('owner');
      const wallet = await personalWallet(owner, '40');
      chain.unavailable();
      const orderId = await readyOffRamp('/wallets/me/off-ramp', owner, '40', 'tk-sell');
      await expect(order(orderId)).resolves.toMatchObject({ status: 'PENDING', depositStartedAt: null, depositTxHash: null });

      chain.unavailable(false);
      await service.sweep(new Date());
      await expect(chainService.balances(wallet.address)).resolves.toMatchObject({ trnsk: '0' });
      await expect(deposits(orderId)).resolves.toHaveLength(1);
    });

    // Regression (2026-12-14): the balance read straight from the chain, so it stayed whole after Withdraw until the
    // deposit was mined, and the same tokens could be withdrawn twice.
    it('takes a confirmed withdrawal off the balance at once, until it is paid out or given up', async () => {
      const owner = await person('owner');
      const wallet = await personalWallet(owner, '100');
      const balance = async () => (await request(app.getHttpServer()).get(`${API}/wallets/me`).set('Cookie', owner.cookie).expect(200)).body.balances.trnsk as string;
      chain.holdTransfers();

      const { body } = await post('/wallets/me/off-ramp', owner, { tokenAmount: '40' }).expect(201);
      const orderId = body.order.id as string;
      // Before Transak asks for the deposit: already deducted, and not spendable a second time.
      expect(await balance()).toBe('60');
      await post('/wallets/me/off-ramp', owner, { tokenAmount: '70' }).expect(409);

      // Sent but not mined: the chain still shows 100, the wallet 60.
      transak.setOrder({ id: 'tk-held', partnerOrderId: orderId, isBuyOrSell: 'SELL', status: 'AWAITING_PAYMENT_FROM_USER', walletAddress: depositAddress, cryptoAmount: '40' });
      await sweep();
      await expect(deposits(orderId)).resolves.toHaveLength(1);
      await expect(chainService.balances(wallet.address)).resolves.toMatchObject({ trnsk: '100' });
      expect(await balance()).toBe('60');

      // Mined: counted once, not twice.
      chain.mineHeld();
      expect(await balance()).toBe('60');
      transak.setOrder({ id: 'tk-held', isBuyOrSell: 'SELL', status: 'COMPLETED' });
      await sweep();
      await expect(order(orderId)).resolves.toMatchObject({ status: 'CONFIRMED' });
      expect(await balance()).toBe('60');

      // A withdrawal never submitted to Transak is cancelled after the hour, and gives its tokens back.
      const { body: abandoned } = await post('/wallets/me/off-ramp', owner, { tokenAmount: '25' }).expect(201);
      expect(await balance()).toBe('35');
      await service.sweep(new Date(Date.now() + 61 * 60_000));
      await expect(order(abandoned.order.id)).resolves.toMatchObject({ status: 'CANCELLED' });
      expect(await balance()).toBe('60');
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

      // The lead starts it; its deposit goes from the organization's wallet, authorised by the lead.
      const orderId = await readyOffRamp(offRamp, lead, '120', 'tk-org');
      expect(transak.widgetRequests.at(-1)).toMatchObject({ product: 'SELL', walletAddress: org.wallet.address, cryptoAmount: '120' });
      await expect(chainService.balances(org.wallet.address)).resolves.toMatchObject({ trnsk: '180' });
      expect((await deposits(orderId))[0].actorId).toBe(lead.accountId);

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
    transak.setOrder({ id: 'tk-buy', partnerOrderId: onRamp, isBuyOrSell: 'BUY', status: 'COMPLETED', transactionHash: chain.deliver(wallet.address, chainService.toUnits('100')) });
    await sweep();

    const personalSell = await post('/wallets/me/off-ramp', owner, { tokenAmount: '30' }).expect(201);
    const orgSell = await post(`/organizations/${org.id}/wallet/off-ramp`, admin, { tokenAmount: '30' }).expect(201);
    for (const [id, ref] of [[personalSell.body.order.id, 'tk-s1'], [orgSell.body.order.id, 'tk-s2']]) {
      transak.setOrder({ id: ref, partnerOrderId: id, isBuyOrSell: 'SELL', status: 'AWAITING_PAYMENT_FROM_USER', walletAddress: depositAddress, cryptoAmount: '30' });
    }
    await sweep();
    expect(await prisma.activityLog.count({ where: { action: 'OFF_RAMP_DEPOSIT_SENT' } })).toBe(2);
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
