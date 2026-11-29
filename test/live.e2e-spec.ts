import type { INestApplication } from '@nestjs/common';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { ChainService } from '../src/features/chain/chain.service.js';
import { CHAIN_DRIVER } from '../src/features/chain/chain.types.js';
import { DomainEventService } from '../src/features/domain-event/domain-event.service.js';
import { LivePublisher } from '../src/features/live/bus/live-publisher.js';
import { LiveHub } from '../src/features/live/stream/live-hub.js';
import { WalletService } from '../src/features/wallet/wallet.service.js';
import type { MembershipRole } from '../src/generated/prisma/enums.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { API, ORIGIN, bootstrapAdmin, createTestApp, login, register, resetDatabase, seeded, testAdmin } from './e2e/helpers.js';
import type { FakeChainDriver } from './e2e/fake-chain.driver.js';

type Session = { cookie: string; csrfToken: string };
type Person = Session & { accountId: string; email: string };
type Pushed = { type: string; id: string; data: { id: string | null; data: unknown } };

// S8 live updates: real SSE connections to a listening app, over the e2e suite's own redis-server.
describe('Live updates (e2e)', () => {
  let app: INestApplication<App>;
  let base: string;
  let prisma: PrismaService;
  let chain: FakeChainDriver;
  let chainService: ChainService;
  let wallets: WalletService;
  const streams: { close: () => void }[] = [];

  beforeAll(async () => {
    app = await createTestApp();
    await app.listen(0, '127.0.0.1');
    base = `http://127.0.0.1:${((app.getHttpServer() as unknown as Server).address() as AddressInfo).port}${API}`;
    prisma = app.get(PrismaService);
    chain = app.get<FakeChainDriver>(CHAIN_DRIVER);
    chainService = app.get(ChainService);
    wallets = app.get(WalletService);
  });

  beforeEach(async () => {
    await resetDatabase(app);
    chain.reset();
  });

  afterEach(() => {
    for (const stream of streams.splice(0)) stream.close();
  });

  afterAll(async () => {
    await app.close();
  });

  async function person(name: string): Promise<Person> {
    const email = `${name}@example.com`;
    const created = await register(app, { email, displayName: name }).expect(201);
    return { accountId: created.body.id as string, email, ...(await login(app, { email })) };
  }

  const send = (method: 'post' | 'patch', path: string, { cookie, csrfToken }: Session, body: object = {}) =>
    request(app.getHttpServer())[method](`${API}${path}`).set('Cookie', cookie).set('Origin', ORIGIN).set('X-CSRF-Token', csrfToken).send(body);

  // Opens an SSE stream and collects its events; resolves once the server says it is ready.
  async function stream(path: string, who?: Session, lastEventId?: string) {
    const abort = new AbortController();
    const headers: Record<string, string> = {};
    if (who) headers.Cookie = who.cookie;
    if (lastEventId) headers['Last-Event-ID'] = lastEventId;
    const res = await fetch(`${base}${path}`, { headers, signal: abort.signal });
    const events: Pushed[] = [];
    const state = { ended: false };
    if (res.ok) {
      void (async () => {
        const reader = res.body!.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        try {
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });
            for (let end = buffer.indexOf('\n\n'); end >= 0; end = buffer.indexOf('\n\n')) {
              const block = buffer.slice(0, end);
              buffer = buffer.slice(end + 2);
              const event = { type: 'message', id: '', data: '' };
              for (const line of block.split('\n')) {
                const [field, ...rest] = line.split(':');
                const value = rest.join(':').replace(/^ /, '');
                if (field === 'event') event.type = value;
                else if (field === 'id') event.id = value;
                else if (field === 'data') event.data += value;
              }
              events.push({ type: event.type, id: event.id, data: event.data ? JSON.parse(event.data) : null });
            }
          }
        } catch {
          // aborted
        }
        state.ended = true;
      })();
    }
    const handle = {
      status: res.status,
      events,
      get ended() {
        return state.ended;
      },
      of: (type: string) => events.filter((e) => e.type === type),
      waitFor: async (predicate: (e: Pushed) => boolean, ms = 4000) => {
        const until = Date.now() + ms;
        for (;;) {
          const found = events.find(predicate);
          if (found) return found;
          if (Date.now() > until) throw new Error(`No matching event; got ${events.map((e) => e.type).join(', ')}`);
          await new Promise((r) => setTimeout(r, 20));
        }
      },
      close: () => abort.abort(),
    };
    streams.push(handle);
    if (res.ok) await handle.waitFor((e) => e.type === 'ready');
    return handle;
  }

  // Time for anything still in flight to arrive, before checking that something did not.
  const settle = () => new Promise((r) => setTimeout(r, 300));

  async function organization(name: string, members: [Person, MembershipRole][]) {
    const org = await prisma.organization.create({
      data: { applicantId: members[0][0].accountId, name, type: 'NGO', verificationStatus: 'VERIFIED', wallet: { create: wallets.toStoredWallet(wallets.generateWallet()) } },
      select: { id: true, wallet: { select: { address: true } } },
    });
    for (const [who, role] of members) await prisma.organizationMembership.create({ data: { organizationId: org.id, accountId: who.accountId, role } });
    return { id: org.id, wallet: org.wallet! };
  }

  async function fundsRequest(eventId: string, who: Person) {
    const categoryId = (await prisma.resourceCategory.findUniqueOrThrow({ where: { code: 'MONETARY' } })).id;
    const created = await send('post', `/events/${eventId}/requests`, who, {
      title: 'Cooking fuel', description: 'Synthetic request.', locationId: seeded.bukitJalil,
      items: [{ categoryId, description: 'Funds for cooking fuel', targetQuantity: '150', unit: 'TRNSK' }],
    }).expect(201);
    return { requestId: created.body.id as string, donations: `/requests/${created.body.id}/items/${created.body.items[0].id}/donations` };
  }

  it('refuses the signed-in stream without a session', async () => {
    expect((await stream('/live')).status).toBe(401);
  });

  it('pushes a donation to the requester, the donor and the public, each in its own shape, and nothing to others', async () => {
    const leadCoordinator = await person('lead');
    const lead = await organization('Lead Org', [[leadCoordinator, 'LEAD_COORDINATOR']]);
    const event = await prisma.event.create({ data: { createdById: leadCoordinator.accountId, title: 'Simulated flood relief', status: 'ACTIVE' } });
    await prisma.eventParticipation.create({ data: { eventId: event.id, organizationId: lead.id, invitedById: leadCoordinator.accountId, role: 'LEAD', status: 'ACTIVE', acceptedAt: new Date() } });
    const requester = await person('requester');
    const donor = await person('donor');
    const outsider = await person('outsider');
    chain.fund((await wallets.findByAccountId(donor.accountId))!.address, chainService.toUnits('500'));
    const { requestId, donations } = await fundsRequest(event.id, requester);

    const requesterStream = await stream('/live', requester);
    const donorStream = await stream('/live', donor);
    const outsiderStream = await stream('/live', outsider);
    const publicStream = await stream('/public/live');
    const leadStream = await stream('/live', leadCoordinator);

    const donated = await send('post', donations, donor, { amount: '40' }).expect(201);

    // The requester: its notification and unread count, its request as its managing view shows it, its wallet.
    const notice = await requesterStream.waitFor((e) => e.type === 'notification');
    expect(notice.data.data).toMatchObject({ notification: { type: 'DONATION_RECEIVED', params: { tokenAmount: '40' } }, unreadCount: 1 });
    // The request's own creation may still be arriving: wait for the push that carries the receipt.
    type Managed = { id: string; items: { receipts: { id: string }[] }[] };
    const managed = await requesterStream.waitFor((e) => e.type === 'request' && (e.data.data as Managed).items[0].receipts.length > 0);
    expect(managed.data).toMatchObject({ id: requestId, data: { id: requestId, items: [{ receipts: [{ id: donated.body.id }] }] } });
    expect((await requesterStream.waitFor((e) => e.type === 'wallet')).data.data).toMatchObject({ balances: { trnsk: '40' } });

    // The donor: its wallet only.
    expect((await donorStream.waitFor((e) => e.type === 'wallet')).data.data).toMatchObject({ balances: { trnsk: '460' } });
    // The lead: the event workspace.
    expect((await leadStream.waitFor((e) => e.type === 'event')).data.id).toBe(event.id);

    // Everyone, signed in or not: the public event page and the money trail, never the donor.
    const trail = await publicStream.waitFor((e) => e.type === 'money-trail');
    expect(trail.data.data).toMatchObject({ kind: 'DONATION', id: donated.body.id, tokenAmount: '40', recipient: { type: 'MEMBER' } });
    await publicStream.waitFor((e) => e.type === 'public-event');
    await outsiderStream.waitFor((e) => e.type === 'money-trail');

    await settle();
    expect(donorStream.of('request')).toEqual([]);
    expect(donorStream.of('notification')).toEqual([]);
    expect(outsiderStream.events.map((e) => e.type).filter((t) => !['ready', 'ping', 'public-event', 'money-trail'].includes(t))).toEqual([]);
    expect(publicStream.events.map((e) => e.type).filter((t) => !['ready', 'ping', 'public-event', 'money-trail'].includes(t))).toEqual([]);
    for (const s of [publicStream, outsiderStream]) {
      const text = JSON.stringify(s.events);
      expect(text).not.toContain(donor.accountId);
      expect(text).not.toContain(requester.accountId);
    }
  });

  it('publishes only after the work succeeded: a failed step pushes nothing', async () => {
    const me = await person('me');
    const mine = await stream('/live', me);
    const events = app.get(DomainEventService);
    const live = app.get(LivePublisher);
    const notice = (key: string) => ({ type: 'REQUEST_TARGET_MET' as const, to: [{ accountId: me.accountId }], subjectType: 'AidRequest' as const, subjectId: randomUUID(), params: { requestTitle: key }, sourceKey: key });

    await expect(live.scope(async () => {
      await events.emit({ notify: [notice('test:failed')] });
      throw new Error('the step failed');
    })).rejects.toThrow('the step failed');
    await live.scope(() => events.emit({ notify: [notice('test:done')] }));

    const pushed = await mine.waitFor((e) => e.type === 'notification');
    expect((pushed.data.data as { notification: { params: unknown } }).notification.params).toEqual({ requestTitle: 'test:done' });
    await settle();
    expect(mine.of('notification')).toHaveLength(1);
  });

  it('keeps the organization wallet to its ORG_ADMINs and LEAD_COORDINATORs, and follows a role change', async () => {
    const admin = await person('admin');
    const lead = await person('leadcoordinator');
    const staff = await person('staff');
    const org = await organization('Relief Org', [[admin, 'ORG_ADMIN'], [lead, 'LEAD_COORDINATOR'], [staff, 'STAFF']]);
    chain.fund(org.wallet.address, chainService.toUnits('100'));
    const adminStream = await stream('/live', admin);
    const staffStream = await stream('/live', staff);

    await send('post', `/organizations/${org.id}/wallet/off-ramp`, lead, { tokenAmount: '10' }).expect(201);
    expect((await adminStream.waitFor((e) => e.type === 'organization-wallet')).data.id).toBe(org.id);
    await settle();
    expect(staffStream.of('organization-wallet')).toEqual([]);

    // Promoted while connected: the stream now follows the wallet too.
    const membershipId = (await prisma.organizationMembership.findFirstOrThrow({ where: { accountId: staff.accountId } })).id;
    await send('patch', `/organizations/${org.id}/members/${membershipId}`, admin, { role: 'LEAD_COORDINATOR' }).expect(200);
    await staffStream.waitFor((e) => e.type === 'notification');
    await settle();
    await send('post', `/organizations/${org.id}/wallet/off-ramp`, lead, { tokenAmount: '10' }).expect(201);
    await staffStream.waitFor((e) => e.type === 'organization-wallet');
  });

  it('replays missed notifications on reconnect, and ends the stream when the account is suspended', async () => {
    const me = await person('me');
    const first = await stream('/live', me);
    const lastId = first.events.at(-1)!.id;
    first.close();

    const events = app.get(DomainEventService);
    await new Promise((r) => setTimeout(r, 5));
    await events.emit({ notify: [{ type: 'REQUEST_TARGET_MET', to: [{ accountId: me.accountId }], subjectType: 'AidRequest', subjectId: randomUUID(), params: { requestTitle: 'while away' }, sourceKey: 'test:away' }] });

    const again = await stream('/live', me, lastId);
    expect(again.of('notification').map((e) => (e.data.data as { notification: { params: unknown } }).notification.params)).toEqual([{ requestTitle: 'while away' }]);

    await bootstrapAdmin(app).expect(201);
    const sysAdmin = await login(app, testAdmin);
    await send('post', `/admin/accounts/${me.accountId}/suspend`, sysAdmin).expect(204);
    const until = Date.now() + 4000;
    while (!again.ended && Date.now() < until) await new Promise((r) => setTimeout(r, 20));
    expect(again.ended).toBe(true);
    expect(app.get(LiveHub).size).toBeLessThanOrEqual(1);
  });
});
