import type { INestApplication } from '@nestjs/common';
import { TransactionHost } from '@nestjs-cls/transactional';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { ChainService } from '../src/features/chain/chain.service.js';
import { CHAIN_DRIVER } from '../src/features/chain/chain.types.js';
import { DomainEventService } from '../src/features/domain-event/domain-event.service.js';
import { WalletService } from '../src/features/wallet/wallet.service.js';
import type { MembershipRole } from '../src/generated/prisma/enums.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { API, ORIGIN, createTestApp, login, register, resetDatabase, seeded } from './e2e/helpers.js';
import type { FakeChainDriver } from './e2e/fake-chain.driver.js';

type Person = { cookie: string; csrfToken: string; accountId: string };

// S8: notifications are written with their action by DomainEventService, to resolved recipients, once.
describe('Notifications (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let chain: FakeChainDriver;
  let chainService: ChainService;
  let wallets: WalletService;
  let events: DomainEventService;
  let txHost: TransactionHost;

  beforeAll(async () => {
    app = await createTestApp();
    prisma = app.get(PrismaService);
    chain = app.get<FakeChainDriver>(CHAIN_DRIVER);
    chainService = app.get(ChainService);
    wallets = app.get(WalletService);
    events = app.get(DomainEventService);
    txHost = app.get(TransactionHost);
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

  const post = (path: string, who: Person, body: object = {}) =>
    request(app.getHttpServer()).post(`${API}${path}`).set('Cookie', who.cookie).set('Origin', ORIGIN).set('X-CSRF-Token', who.csrfToken).send(body);
  const get = (path: string, who: Person) => request(app.getHttpServer()).get(`${API}${path}`).set('Cookie', who.cookie);
  const received = (who: Person) => prisma.notification.findMany({ where: { recipientId: who.accountId }, orderBy: { createdAt: 'asc' } });
  const types = async (who: Person) => (await received(who)).map((n) => n.type).sort();

  async function organization(name: string, members: [Person, MembershipRole, ('INACTIVE' | undefined)?][]) {
    const org = await prisma.organization.create({
      data: { applicantId: members[0][0].accountId, name, type: 'NGO', verificationStatus: 'VERIFIED', wallet: { create: wallets.toStoredWallet(wallets.generateWallet()) } },
    });
    for (const [who, role, status] of members) {
      await prisma.organizationMembership.create({ data: { organizationId: org.id, accountId: who.accountId, role, status: status ?? 'ACTIVE' } });
    }
    return org;
  }

  // An active event led by Lead Org, whose ORG_ADMIN, LEAD_COORDINATOR and inactive LEAD_COORDINATOR are returned.
  async function ledEvent() {
    const leadAdmin = await person('leadadmin');
    const leadCoordinator = await person('leadcoordinator');
    const formerLead = await person('formerlead');
    const lead = await organization('Lead Org', [[leadAdmin, 'ORG_ADMIN'], [leadCoordinator, 'LEAD_COORDINATOR'], [formerLead, 'LEAD_COORDINATOR', 'INACTIVE']]);
    const event = await prisma.event.create({ data: { createdById: leadAdmin.accountId, title: 'Simulated flood relief', status: 'ACTIVE' } });
    await prisma.eventParticipation.create({ data: { eventId: event.id, organizationId: lead.id, invitedById: leadAdmin.accountId, role: 'LEAD', status: 'ACTIVE', acceptedAt: new Date() } });
    return { event, leadAdmin, leadCoordinator, formerLead };
  }

  async function fundsRequest(eventId: string, who: Person, asOrganization = false) {
    const categoryId = (await prisma.resourceCategory.findUniqueOrThrow({ where: { code: 'MONETARY' } })).id;
    const created = await post(`/events/${eventId}/requests`, who, {
      title: 'Cooking fuel', description: 'Synthetic request.', locationId: seeded.bukitJalil, asOrganization,
      items: [{ categoryId, description: 'Funds for cooking fuel', targetQuantity: '150', unit: 'TRNSK' }],
    }).expect(201);
    return { requestId: created.body.id as string, donations: `/requests/${created.body.id}/items/${created.body.items[0].id}/donations` };
  }

  async function donor() {
    const who = await person('donor');
    chain.fund((await wallets.findByAccountId(who.accountId))!.address, chainService.toUnits('500'));
    return who;
  }

  it('tells a member requester of each donation, and the requester and lead when the target is met, never the donor', async () => {
    const { event, leadAdmin, leadCoordinator, formerLead } = await ledEvent();
    const requester = await person('requester');
    const giver = await donor();
    const { requestId, donations } = await fundsRequest(event.id, requester);

    await post(donations, giver, { amount: '100' }).expect(201);
    const [first] = await received(requester);
    expect(first).toMatchObject({
      kind: 'INFO', type: 'DONATION_RECEIVED', subjectType: 'AidRequest', subjectId: requestId, readAt: null,
      params: { requestTitle: 'Cooking fuel', itemDescription: 'Funds for cooking fuel', tokenAmount: '100' },
    });
    expect(first.sourceKey).toBe(`activity:${first.activityId}`);
    await expect(prisma.activityLog.findUniqueOrThrow({ where: { id: first.activityId! } })).resolves.toMatchObject({ action: 'DONATION_CONFIRMED' });
    // The lead heard of the new request; a partial donation tells it nothing.
    expect(await types(leadCoordinator)).toEqual(['REQUEST_SUBMITTED']);

    await post(donations, giver, { amount: '50' }).expect(201);
    expect(await types(requester)).toEqual(['DONATION_RECEIVED', 'DONATION_RECEIVED', 'ITEM_TARGET_MET', 'REQUEST_TARGET_MET']);
    // The lead's coordinators run allocation; its admin and a former coordinator are not told.
    expect(await types(leadCoordinator)).toEqual(['ITEM_TARGET_MET', 'REQUEST_SUBMITTED', 'REQUEST_TARGET_MET']);
    expect(await types(leadAdmin)).toEqual([]);
    expect(await types(formerLead)).toEqual([]);
    expect(await types(giver)).toEqual([]);
    expect(JSON.stringify(await prisma.notification.findMany())).not.toContain(giver.accountId);
  });

  it('tells an organization requester’s admins, lead coordinators and coordinators, not its staff or former members', async () => {
    const { event, leadAdmin } = await ledEvent();
    const admin = await person('admin');
    const coordinator = await person('coordinator');
    const staff = await person('staff');
    const former = await person('former');
    const partner = await organization('Partner Org', [[admin, 'ORG_ADMIN'], [coordinator, 'COORDINATOR'], [staff, 'STAFF'], [former, 'COORDINATOR', 'INACTIVE']]);
    await prisma.eventParticipation.create({ data: { eventId: event.id, organizationId: partner.id, invitedById: leadAdmin.accountId, role: 'PARTICIPANT', status: 'ACTIVE', acceptedAt: new Date() } });
    const giver = await donor();
    const { donations } = await fundsRequest(event.id, coordinator, true);

    await post(donations, giver, { amount: '40' }).expect(201);
    expect(await types(admin)).toEqual(['DONATION_RECEIVED']);
    expect(await types(coordinator)).toEqual(['DONATION_RECEIVED']);
    expect(await types(staff)).toEqual([]);
    expect(await types(former)).toEqual([]);
  });

  it('writes notifications only with their action, never to the actor, once per source, with listed fields only', async () => {
    const actor = await person('actor');
    const other = await person('other');
    const subject = { subjectType: 'AidRequest', subjectId: randomUUID() } as const;
    const params = { requestTitle: 'Cooking fuel' };
    const notice = (sourceKey: string) => ({ type: 'REQUEST_TARGET_MET' as const, to: [{ accountId: actor.accountId }, { accountId: other.accountId }], ...subject, params, sourceKey });

    // A rolled-back action leaves neither its entry nor its notifications.
    await expect(txHost.withTransaction(async () => {
      await events.emit({ log: { action: 'ACCOUNT_REACTIVATED', actorId: actor.accountId, subjectType: 'Account', subjectId: other.accountId, safeBefore: { status: 'SUSPENDED' }, safeAfter: { status: 'ACTIVE' } }, notify: [notice('test:ignored')] });
      throw new Error('the action failed');
    })).rejects.toThrow('the action failed');
    await expect(prisma.notification.count()).resolves.toBe(0);
    await expect(prisma.activityLog.count({ where: { action: 'ACCOUNT_REACTIVATED' } })).resolves.toBe(0);

    // Without an entry, a notification brings its own key; the same key again writes nothing new.
    await events.emit({ actorId: actor.accountId, notify: [notice('test:once')] });
    await events.emit({ actorId: actor.accountId, notify: [notice('test:once')] });
    expect(await types(actor)).toEqual([]);
    expect((await received(other)).map((n) => n.sourceKey)).toEqual(['test:once']);
    await expect(events.emit({ notify: [{ ...notice('test:x'), sourceKey: undefined }] })).rejects.toThrow('needs a sourceKey');

    // params is strict, and a type no feature registered is refused.
    await expect(events.emit({ notify: [{ ...notice('test:y'), params: { ...params, email: 'other@example.com' } } as never] })).rejects.toThrow();
    await expect(events.emit({ notify: [{ ...notice('test:z'), type: 'MADE_UP' } as never] })).rejects.toThrow();
  });

  it('lists, counts and marks read only the caller’s own notifications', async () => {
    const me = await person('me');
    const someoneElse = await person('someone');
    for (const [who, key] of [[me, 'test:1'], [me, 'test:2'], [someoneElse, 'test:3']] as const) {
      await events.emit({ notify: [{ type: 'REQUEST_TARGET_MET', to: [{ accountId: who.accountId }], subjectType: 'AidRequest', subjectId: randomUUID(), params: { requestTitle: key }, sourceKey: key }] });
    }

    const list = await get('/notifications', me).expect(200);
    expect(list.body).toMatchObject({ total: 2, unreadCount: 2, limit: 20, offset: 0 });
    expect(list.body.items.map((n: { params: { requestTitle: string } }) => n.params.requestTitle)).toEqual(['test:2', 'test:1']);
    expect(list.body.items[0]).toEqual({ id: expect.any(String), kind: 'INFO', type: 'REQUEST_TARGET_MET', subject: { type: 'AidRequest', id: expect.any(String) }, params: { requestTitle: 'test:2' }, createdAt: expect.any(String), readAt: null });

    const theirs = (await received(someoneElse))[0].id;
    await post(`/notifications/${theirs}/read`, me).expect(404);
    await post(`/notifications/${list.body.items[1].id}/read`, me).expect(204);
    await expect(get('/notifications/unread-count', me).expect(200)).resolves.toMatchObject({ body: { unreadCount: 1 } });
    expect((await get('/notifications?unread=true', me).expect(200)).body.items.map((n: { id: string }) => n.id)).toEqual([list.body.items[0].id]);

    await post('/notifications/read-all', me).expect(204);
    await expect(get('/notifications/unread-count', me).expect(200)).resolves.toMatchObject({ body: { unreadCount: 0 } });
    await expect(get('/notifications/unread-count', someoneElse).expect(200)).resolves.toMatchObject({ body: { unreadCount: 1 } });
    await request(app.getHttpServer()).get(`${API}/notifications`).expect(401);
  });
});
