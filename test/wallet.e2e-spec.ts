import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import type { MembershipRole } from '../src/generated/prisma/enums.js';
import { ChainService } from '../src/features/chain/chain.service.js';
import { CHAIN_DRIVER } from '../src/features/chain/chain.types.js';
import { WalletService } from '../src/features/wallet/wallet.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { API, ORIGIN, createTestApp, login, register, resetDatabase } from './e2e/helpers.js';
import type { FakeChainDriver } from './e2e/fake-chain.driver.js';

type Person = { cookie: string; csrfToken: string; accountId: string };

describe('Wallets (e2e)', () => {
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

  // A verified organization with its wallet, as apply now creates it.
  async function organization(name: string, members: [Person, MembershipRole][]) {
    const org = await prisma.organization.create({
      data: {
        applicantId: members[0][0].accountId, name, type: 'NGO', verificationStatus: 'VERIFIED',
        wallet: { create: wallets.toStoredWallet(wallets.generateWallet()) },
      },
      select: { id: true, wallet: { select: { id: true, address: true } } },
    });
    for (const [who, role] of members) await prisma.organizationMembership.create({ data: { organizationId: org.id, accountId: who.accountId, role } });
    return { id: org.id, wallet: org.wallet! };
  }

  const get = (path: string, who?: Person) => {
    const req = request(app.getHttpServer()).get(`${API}${path}`);
    return who ? req.set('Cookie', who.cookie) : req;
  };

  it('creates the organization wallet with the application, in the same insert', async () => {
    const applicant = await person('applicant');
    const res = await request(app.getHttpServer())
      .post(`${API}/organizations`)
      .set('Cookie', applicant.cookie)
      .set('Origin', ORIGIN)
      .set('X-CSRF-Token', applicant.csrfToken)
      .send({ name: 'New Relief Org', type: 'NGO', verificationEvidenceRef: 'synthetic/evidence.pdf' })
      .expect(201);

    const wallet = await prisma.wallet.findUniqueOrThrow({ where: { organizationId: res.body.id } });
    expect(wallet).toMatchObject({ accountId: null, network: 'SEPOLIA', address: expect.stringMatching(/^0x[0-9a-f]{40}$/) });
    // Its key decrypts and signs as the wallet's own address.
    chain.fund(wallet.address, chainService.toUnits('5'));
    const other = (await wallets.findByAccountId(applicant.accountId))!;
    await wallets.sendFrom(wallet.id, other.address, '5');
    await expect(chainService.balances(other.address)).resolves.toMatchObject({ trnsk: '5' });
  });

  it("shows the signed-in account's wallet with chain balances and its transfers", async () => {
    const donor = await person('donor');
    const recipient = await person('recipient');
    const mine = (await wallets.findByAccountId(donor.accountId))!;
    const theirs = (await wallets.findByAccountId(recipient.accountId))!;
    chain.fund(mine.address, chainService.toUnits('100'));
    await prisma.tokenTransfer.create({
      data: { senderWalletId: mine.id, recipientWalletId: theirs.id, tokenAmount: '25.5', status: 'PENDING' },
    });

    const res = await get('/wallets/me', donor).expect(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body).toMatchObject({
      id: mine.id,
      owner: { type: 'ACCOUNT' },
      address: mine.address,
      network: 'SEPOLIA',
      balances: { trnsk: '100', eth: '0' },
      transfers: [{ direction: 'OUT', counterpartyAddress: theirs.address, tokenAmount: '25.5', status: 'PENDING', chainTxHash: null, donation: null }],
      providerOrders: [],
    });
    const received = await get('/wallets/me', recipient).expect(200);
    expect(received.body.transfers).toMatchObject([{ direction: 'IN', counterpartyAddress: mine.address }]);
    // Never the key, in any form.
    expect(JSON.stringify(res.body)).not.toMatch(/encrypted|privateKey|keyVersion/i);

    await get('/wallets/me').expect(401);
  });

  it("shows the organization wallet only to its ORG_ADMINs and LEAD_COORDINATORs", async () => {
    const admin = await person('admin');
    const lead = await person('lead');
    const coordinator = await person('coordinator');
    const staff = await person('staff');
    const outsider = await person('outsider');
    const org = await organization('Relief Org', [[admin, 'ORG_ADMIN'], [lead, 'LEAD_COORDINATOR'], [coordinator, 'COORDINATOR'], [staff, 'STAFF']]);
    await organization('Other Org', [[outsider, 'ORG_ADMIN']]);
    chain.fund(org.wallet.address, chainService.toUnits('400'));

    for (const allowed of [admin, lead]) {
      const res = await get(`/organizations/${org.id}/wallet`, allowed).expect(200);
      expect(res.body).toMatchObject({ owner: { type: 'ORGANIZATION', organizationId: org.id }, address: org.wallet.address, balances: { trnsk: '400' } });
    }
    for (const refused of [coordinator, staff, outsider]) await get(`/organizations/${org.id}/wallet`, refused).expect(403);
  });
});
