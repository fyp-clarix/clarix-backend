import type { INestApplication } from '@nestjs/common';
import { concat, getBytes, keccak256, toUtf8Bytes } from 'ethers';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AnchorService } from '../src/features/audit/anchor/anchor.service.js';
import { AUDIT_CHAIN_DRIVER } from '../src/features/audit/audit-chain.types.js';
import { ChainService } from '../src/features/chain/chain.service.js';
import { CHAIN_DRIVER } from '../src/features/chain/chain.types.js';
import { WalletService } from '../src/features/wallet/wallet.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { API, ORIGIN, createTestApp, login, register, resetDatabase, seeded } from './e2e/helpers.js';
import type { FakeAuditChainDriver } from './e2e/fake-audit-chain.driver.js';
import type { FakeChainDriver } from './e2e/fake-chain.driver.js';

type Person = { cookie: string; csrfToken: string; accountId: string };

const MINUTE = 60_000;

// Written here, not imported from src: the check a donor would run with only the public response.
function canonical(value: unknown): string {
  if (value === null || value === undefined) return 'null';
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (typeof value === 'object') {
    return `{${Object.keys(value as object)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonical((value as Record<string, unknown>)[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value);
}
const pair = (a: string, b: string) => keccak256(concat([getBytes(a < b ? a : b), getBytes(a < b ? b : a)]));
function rootFromPublicProof(body: { record: unknown; privateDigest: string; anchor: { proof: string[] } }): string {
  const publicDigest = keccak256(toUtf8Bytes(canonical(body.record)));
  const leaf = keccak256(keccak256(concat([getBytes(publicDigest), getBytes(body.privateDigest)])));
  return body.anchor.proof.reduce((node, sibling) => pair(node, sibling), leaf);
}

// S7 checklist (revised 2026-11-29): the whole activity log is anchored in batches; public entries can be checked
// against the chain from the public response alone.
describe('Activity-log anchoring (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let audit: FakeAuditChainDriver;
  let anchors: AnchorService;
  let chain: FakeChainDriver;
  let chainService: ChainService;
  let wallets: WalletService;
  // Each test moves the worker's clock forward from here.
  let clock: number;
  const later = (minutes: number) => new Date((clock += minutes * MINUTE));

  beforeAll(async () => {
    app = await createTestApp();
    prisma = app.get(PrismaService);
    audit = app.get<FakeAuditChainDriver>(AUDIT_CHAIN_DRIVER);
    anchors = app.get(AnchorService);
    chain = app.get<FakeChainDriver>(CHAIN_DRIVER);
    chainService = app.get(ChainService);
    wallets = app.get(WalletService);
  });

  beforeEach(async () => {
    await resetDatabase(app);
    audit.reset();
    chain.reset();
    clock = Date.now();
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
  const publicGet = (path: string) => request(app.getHttpServer()).get(`${API}/public/audit${path}`);

  // A member's 150 TRNSK request in an active event, and a donor who gives `amount` of it.
  async function donation(amount = '60') {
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
    chain.fund((await wallets.findByAccountId(donor.accountId))!.address, chainService.toUnits('500'));
    const res = await post(`/requests/${created.body.id}/items/${created.body.items[0].id}/donations`, donor, { amount }).expect(201);
    const confirmed = await prisma.activityLog.findFirstOrThrow({ where: { action: 'DONATION_CONFIRMED', subjectId: res.body.id } });
    return { donor, donationId: res.body.id as string, confirmedId: confirmed.id };
  }

  const leafCount = () => prisma.anchorLeaf.count();
  const entryCount = () => prisma.activityLog.count();

  it('anchors every entry once, and a public entry verifies against the chain from its public proof alone', async () => {
    const { donor, confirmedId } = await donation();
    const registered = await prisma.activityLog.findFirstOrThrow({ where: { action: 'ACCOUNT_REGISTERED' } });

    // Not anchored yet: the record is shown, the anchor is null.
    const before = await publicGet(`/activities/${confirmedId}`).expect(200);
    expect(before.body).toMatchObject({ leafFormat: 1, record: { id: confirmedId, action: 'DONATION_CONFIRMED' }, anchor: null, leafHash: null });

    await anchors.tick(later(2)); // builds batch 0 and sends it
    await anchors.tick(later(1)); // confirms it
    expect(audit.sent).toHaveLength(1);
    await expect(leafCount()).resolves.toBe(await entryCount());
    const batch = await prisma.anchorBatch.findFirstOrThrow();
    expect(batch).toMatchObject({ number: 0, status: 'SUCCEEDED', leafCount: await entryCount(), chainTxHash: audit.sent[0].txHash });

    const proof = await publicGet(`/activities/${confirmedId}`).expect(200);
    expect(proof.body.anchor).toMatchObject({ batchNumber: 0, root: batch.root, network: 'SEPOLIA', contractAddress: audit.contractAddress });
    // A donor's check: re-hash the published record, walk the proof, compare with the root on the chain.
    expect(rootFromPublicProof(proof.body)).toBe(await audit.rootOf(0));

    // Changing any published field breaks it.
    const tampered = { ...proof.body, record: { ...proof.body.record, safeAfter: { ...proof.body.record.safeAfter, chainTxHash: `0x${'0'.repeat(64)}` } } };
    expect(rootFromPublicProof(tampered)).not.toBe(await audit.rootOf(0));

    // The donor's account is committed in the private part only; private entries are not listed at all.
    expect(JSON.stringify(proof.body)).not.toContain(donor.accountId);
    expect(JSON.stringify(proof.body)).not.toContain('donor@example.com');
    expect(proof.body).not.toHaveProperty('salt');
    await publicGet(`/activities/${registered.id}`).expect(404);

    const list = await publicGet('/batches').expect(200);
    expect(list.body).toMatchObject({ total: 1, items: [{ batchNumber: 0, root: batch.root, leafCount: batch.leafCount }] });
  });

  it('keeps the action working while the chain is down, then anchors once it returns (NFR-06)', async () => {
    audit.unavailable();
    const { confirmedId } = await donation();

    await anchors.tick(later(2));
    const pending = await prisma.anchorBatch.findFirstOrThrow();
    expect(pending).toMatchObject({ status: 'PENDING', attempts: 1, chainTxHash: null, lastError: expect.stringContaining('unreachable') });
    expect(audit.sent).toHaveLength(0);

    // Before its backoff ends nothing is tried; after it, the same batch goes out.
    audit.unavailable(false);
    await anchors.tick(later(1));
    expect(audit.sent).toHaveLength(0);
    await anchors.tick(later(11));
    await anchors.tick(later(1));
    expect(audit.sent).toHaveLength(1);
    await expect(prisma.anchorBatch.findFirstOrThrow()).resolves.toMatchObject({ number: 0, status: 'SUCCEEDED' });
    expect((await publicGet(`/activities/${confirmedId}`).expect(200)).body.anchor).not.toBeNull();
  });

  it('numbers batches consecutively, waits for the interval, and puts each entry in exactly one batch', async () => {
    await donation();
    await anchors.tick(later(2));
    await anchors.tick(later(1));
    const first = await leafCount();

    // A new entry, and an entry that commits late with an old timestamp: both wait for the next batch.
    await person('newcomer');
    await prisma.activityLog.create({ data: { action: 'ACCOUNT_REGISTERED', subjectType: 'Account', subjectId: '019acb2e-5c3a-7d1e-8f01-23456789abcd', occurredAt: new Date(clock - 30 * MINUTE) } });
    await anchors.tick(later(2)); // within the interval: nothing new
    expect(audit.sent).toHaveLength(1);

    await anchors.tick(later(10));
    await anchors.tick(later(1));
    expect(audit.sent.map((s) => s.batchNumber)).toEqual([0, 1]);
    const second = await prisma.anchorBatch.findFirstOrThrow({ where: { number: 1 } });
    expect(second.leafCount).toBe((await entryCount()) - first);
    await expect(leafCount()).resolves.toBe(await entryCount());
  });

  it('never anchors a batch twice when its transaction hash was lost, and resends a reverted one', async () => {
    await donation();
    await anchors.tick(later(2));
    // As if the process died after sending but before saving the hash.
    await prisma.anchorBatch.updateMany({ data: { chainTxHash: null } });
    await anchors.tick(later(1));
    expect(audit.sent).toHaveLength(1);
    await expect(prisma.anchorBatch.findFirstOrThrow()).resolves.toMatchObject({ status: 'SUCCEEDED', chainTxHash: null });

    await person('another');
    audit.failNext();
    await anchors.tick(later(11)); // batch 1 sent, but it reverts
    await anchors.tick(later(1)); // the revert is seen: retried
    await anchors.tick(later(1));
    await anchors.tick(later(1));
    expect(audit.sent.map((s) => s.batchNumber)).toEqual([0, 1, 1]);
    await expect(prisma.anchorBatch.findFirstOrThrow({ where: { number: 1 } })).resolves.toMatchObject({ status: 'SUCCEEDED' });
  });

  it('takes the next free number when another anchor already holds ours', async () => {
    const { confirmedId } = await donation();
    audit.preAnchor(0, keccak256(toUtf8Bytes('someone else')));

    await anchors.tick(later(2)); // batch 0 is taken: renumbered to 1
    await anchors.tick(later(1)); // sent as 1
    await anchors.tick(later(1)); // confirmed
    expect(audit.sent.map((s) => s.batchNumber)).toEqual([1]);
    const proof = await publicGet(`/activities/${confirmedId}`).expect(200);
    expect(proof.body.anchor.batchNumber).toBe(1);
    expect(rootFromPublicProof(proof.body)).toBe(await audit.rootOf(1));
  });
});
