import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import type { EventStatus, MembershipRole } from '../src/generated/prisma/enums.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { API, ORIGIN, bootstrapAdmin, createTestApp, login, register, resetDatabase, seeded, testAdmin } from './e2e/helpers.js';

type Session = { cookie: string; csrfToken: string };
type Person = Session & { accountId: string };

describe('Aid requests and the public event view (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let monetary: string;

  beforeAll(async () => {
    app = await createTestApp();
    prisma = app.get(PrismaService);
  });

  beforeEach(async () => {
    await resetDatabase(app);
    monetary = (await prisma.resourceCategory.findUniqueOrThrow({ where: { code: 'MONETARY' } })).id;
  });

  afterAll(async () => {
    await app.close();
  });

  async function person(name: string): Promise<Person> {
    const email = `${name}@example.com`;
    const created = await register(app, { email, displayName: name }).expect(201);
    return { accountId: created.body.id as string, ...(await login(app, { email })) };
  }

  // Set up directly: organizations, members and event participation are covered by their own specs.
  async function organization(name: string, members: [Person, MembershipRole][]) {
    const org = await prisma.organization.create({ data: { applicantId: members[0][0].accountId, name, type: 'NGO', verificationStatus: 'VERIFIED' } });
    for (const [who, role] of members) await prisma.organizationMembership.create({ data: { organizationId: org.id, accountId: who.accountId, role } });
    return org;
  }

  async function event(creator: Person, participants: { id: string }[], status: EventStatus = 'ACTIVE', title = 'Simulated flood relief') {
    const created = await prisma.event.create({ data: { createdById: creator.accountId, title, status } });
    for (const [index, org] of participants.entries()) {
      await prisma.eventParticipation.create({
        data: { eventId: created.id, organizationId: org.id, invitedById: creator.accountId, role: index === 0 ? 'LEAD' : 'PARTICIPANT', status: 'ACTIVE', acceptedAt: new Date() },
      });
    }
    return created;
  }

  const send = (method: 'post' | 'patch' | 'get', path: string, { cookie, csrfToken }: Session, body?: object) => {
    const req = request(app.getHttpServer())[method](`${API}${path}`).set('Cookie', cookie);
    return method === 'get' ? req : req.set('Origin', ORIGIN).set('X-CSRF-Token', csrfToken).send(body ?? {});
  };

  const food = (target = '100') => ({ categoryId: seeded.food, description: 'Family food packs', targetQuantity: target, unit: 'pack' });
  const funds = (target = '150') => ({ categoryId: monetary, description: 'Funds for cooking fuel', targetQuantity: target, unit: 'TRNSK' });
  const body = (overrides: object = {}) => ({ title: 'Food for evacuees', description: 'Synthetic request at the relief point.', locationId: seeded.bukitJalil, items: [food()], ...overrides });

  const create = (eventId: string, who: Session, overrides: object = {}) => send('post', `/events/${eventId}/requests`, who, body(overrides));

  // The test world: an active event led by Lead Org, with Partner Org taking part and Outsider Org not.
  async function world() {
    const admin = await person('creator'); // creates events directly; not the system admin
    const member = await person('member');
    const coordinator = await person('coordinator');
    const staff = await person('staff');
    const lead = await person('lead');
    const outsider = await person('outsider');
    const leadOrg = await organization('Lead Org', [[lead, 'LEAD_COORDINATOR']]);
    const partnerOrg = await organization('Partner Org', [[coordinator, 'COORDINATOR'], [staff, 'STAFF']]);
    const outsiderOrg = await organization('Outsider Org', [[outsider, 'COORDINATOR']]);
    const active = await event(admin, [leadOrg, partnerOrg]);
    return { admin, member, coordinator, staff, lead, outsider, leadOrg, partnerOrg, outsiderOrg, active };
  }

  describe('creating', () => {
    it('lets a member request goods and funds, paid to their own wallet, logged under one correlation id', async () => {
      const { member, active } = await world();

      const res = await create(active.id, member, { items: [food('100.500'), funds()] }).expect(201);

      expect(res.body).toMatchObject({
        event: { id: active.id, status: 'ACTIVE' },
        requester: { type: 'MEMBER', organization: null },
        submittedBy: { id: member.accountId },
        location: { id: seeded.bukitJalil, latitude: expect.any(Number) },
        items: [
          { type: 'GOODS', unit: 'pack', targetQuantity: '100.5', status: 'OPEN', hasContribution: false, progress: { completedQuantity: '0', committedQuantity: '0', pendingQuantity: '0', availableQuantity: '100.5' } },
          { type: 'FUNDS', unit: 'TRNSK', targetQuantity: '150' },
        ],
      });
      const wallet = await prisma.wallet.findUniqueOrThrow({ where: { accountId: member.accountId } });
      const items = await prisma.requestItem.findMany({ where: { requestId: res.body.id }, orderBy: { createdAt: 'asc' } });
      expect(items.map((i) => i.fundsRecipientWalletId)).toEqual([null, wallet.id]);

      const logs = await prisma.activityLog.findMany({ where: { action: { in: ['AID_REQUEST_CREATED', 'REQUEST_ITEM_ADDED'] } } });
      expect(logs).toHaveLength(3);
      expect(new Set(logs.map((l) => l.correlationId)).size).toBe(1);
      // Free text never reaches the log.
      expect(JSON.stringify(logs)).not.toContain('Food for evacuees');
    });

    it('lets a COORDINATOR of a participating organization request for it, and refuses STAFF, outsiders and the admin', async () => {
      const { coordinator, staff, outsider, active, partnerOrg } = await world();
      await bootstrapAdmin(app).expect(201);
      const systemAdmin = await login(app, testAdmin);

      const res = await create(active.id, coordinator, { asOrganization: true }).expect(201);
      expect(res.body.requester).toEqual({ type: 'ORGANIZATION', organization: { id: partnerOrg.id, name: 'Partner Org', logoUrl: null } });

      await create(active.id, staff, { asOrganization: true }).expect(403);
      await create(active.id, outsider, { asOrganization: true }).expect(403);
      await create(active.id, systemAdmin).expect(403);
      // Organizations get wallets in S6; until then they can't request funds.
      await create(active.id, coordinator, { asOrganization: true, items: [funds()] }).expect(409);
      // A member of an organization may still make a request as themself.
      await create(active.id, staff).expect(201);
    });

    it('only accepts requests in an active event', async () => {
      const { member, admin, leadOrg } = await world();
      const waiting = await event(admin, [], 'AWAITING_LEAD');
      const closed = await event(admin, [leadOrg], 'CLOSED');

      await create(waiting.id, member).expect(409);
      await create(closed.id, member).expect(409);
      await create('019a4b00-0000-7000-8000-00000000ffff', member).expect(404);
    });

    it('rejects a unit the category does not allow, an unknown place or category, a retired category and a zero target with 400', async () => {
      const { member, active } = await world();
      const retired = await prisma.resourceCategory.create({ data: { code: 'RETIRED', name: 'Retired', supportedType: 'GOODS', allowedUnits: ['box'], active: false } });

      const unit = await create(active.id, member, { items: [food(), { ...food(), unit: 'litre' }] }).expect(400);
      expect(unit.body.message).toBe('Item 2: Unit must be one of: kg, pack');
      await create(active.id, member, { locationId: '019a4b00-0000-7000-8000-00000000ffff' }).expect(400);
      await create(active.id, member, { items: [{ ...food(), categoryId: retired.id, unit: 'box' }] }).expect(400);
      await create(active.id, member, { items: [food('0')] }).expect(400);
      await create(active.id, member, { items: [] }).expect(400);
      await expect(prisma.aidRequest.count()).resolves.toBe(0);
    });
  });

  // 2026-12-14: a request may sit at a point its requester picks on the map, saved as a place only it uses.
  describe('picked places', () => {
    const place = { publicAddress: 'Jalan Hamzah, Kota Bharu, Kelantan', area: 'Kota Bharu', latitude: 6.1254, longitude: 102.2381 };

    it('creates and moves a request at a picked point, and never lists or reuses it', async () => {
      const { member, active } = await world();
      const { locationId: _shared, ...withoutShared } = body();
      const created = (await send('post', `/events/${active.id}/requests`, member, { ...withoutShared, place }).expect(201)).body;
      expect(created.location).toMatchObject({ name: 'Kota Bharu', publicAddress: place.publicAddress, area: 'Kota Bharu', latitude: 6.1254, longitude: 102.2381 });

      // Not a shared place: not listed, and another request can't point at it.
      const listed = await send('get', '/locations', member).expect(200);
      expect(listed.body.items.map((l: { id: string }) => l.id)).not.toContain(created.location.id);
      await create(active.id, member, { locationId: created.location.id }).expect(400);

      const moved = await send('patch', `/requests/${created.id}`, member, { place: { ...place, area: null, publicAddress: 'Jalan Sultan, Kota Bharu' } }).expect(200);
      expect(moved.body.location).toMatchObject({ name: 'Jalan Sultan, Kota Bharu', area: null });
      expect(moved.body.location.id).not.toBe(created.location.id);
    });

    it('refuses both or neither, and a point outside Malaysia', async () => {
      const { member, active } = await world();
      await create(active.id, member, { place }).expect(400);
      const { locationId: _shared, ...withoutShared } = body();
      await send('post', `/events/${active.id}/requests`, member, withoutShared).expect(400);
      await send('post', `/events/${active.id}/requests`, member, { ...withoutShared, place: { ...place, latitude: 35.68, longitude: 139.69 } }).expect(400);
      await expect(prisma.aidRequest.count()).resolves.toBe(0);
    });
  });

  describe('editing', () => {
    it('lets every term change before any contribution, logging structured changes only', async () => {
      const { member, active } = await world();
      const created = (await create(active.id, member).expect(201)).body;
      const itemId = created.items[0].id;

      await send('patch', `/requests/${created.id}`, member, { title: 'Water for evacuees', locationId: seeded.darulMakmur }).expect(200);
      const item = await send('patch', `/requests/${created.id}/items/${itemId}`, member, { categoryId: seeded.water, unit: 'litre', targetQuantity: '40' }).expect(200);

      expect(item.body).toMatchObject({ type: 'GOODS', category: { code: 'WATER' }, unit: 'litre', targetQuantity: '40' });
      await expect(prisma.activityLog.findFirstOrThrow({ where: { action: 'REQUEST_ITEM_UPDATED' } })).resolves.toMatchObject({
        safeBefore: { categoryId: seeded.food, unit: 'pack', targetQuantity: '100' },
        safeAfter: { categoryId: seeded.water, unit: 'litre', targetQuantity: '40' },
      });
      await expect(prisma.activityLog.findFirstOrThrow({ where: { action: 'AID_REQUEST_UPDATED' } })).resolves.toMatchObject({
        safeBefore: { locationId: seeded.bukitJalil },
        safeAfter: { locationId: seeded.darulMakmur, changedText: ['title'] },
      });

      // Switching to the funds category makes it a FUNDS item paid to the member's wallet.
      const switched = await send('patch', `/requests/${created.id}/items/${itemId}`, member, { categoryId: monetary, unit: 'TRNSK' }).expect(200);
      expect(switched.body.type).toBe('FUNDS');
      await expect(prisma.requestItem.findUniqueOrThrow({ where: { id: itemId } })).resolves.toMatchObject({ fundsRecipientWalletId: expect.any(String) });
    });

    it('after a contribution, fixes category, unit and place and lets the target only go up', async () => {
      const { member, active, partnerOrg } = await world();
      const created = (await create(active.id, member).expect(201)).body;
      const itemId = created.items[0].id;
      await prisma.commitment.create({ data: { itemId, contributorOrganizationId: partnerOrg.id, acceptedQuantity: '30' } });

      await send('patch', `/requests/${created.id}/items/${itemId}`, member, { categoryId: seeded.water, unit: 'litre' }).expect(409);
      await send('patch', `/requests/${created.id}/items/${itemId}`, member, { unit: 'kg' }).expect(409);
      await send('patch', `/requests/${created.id}/items/${itemId}`, member, { targetQuantity: '99' }).expect(409);
      await send('patch', `/requests/${created.id}`, member, { locationId: seeded.darulMakmur }).expect(409);

      const raised = await send('patch', `/requests/${created.id}/items/${itemId}`, member, { targetQuantity: '120', description: 'Family food packs, two-day supply' }).expect(200);
      expect(raised.body).toMatchObject({ targetQuantity: '120', hasContribution: true, progress: { committedQuantity: '30', pendingQuantity: '0', availableQuantity: '90' } });
      await send('patch', `/requests/${created.id}`, member, { title: 'Food for evacuees (updated)' }).expect(200);
    });

    it('refuses any edit once the item or the request has met its target', async () => {
      const { member, active } = await world();
      const created = (await create(active.id, member, { items: [food(), food('5')] }).expect(201)).body;
      await prisma.requestItem.update({ where: { id: created.items[0].id }, data: { status: 'TARGET_MET' } });

      await send('patch', `/requests/${created.id}/items/${created.items[0].id}`, member, { description: 'x' }).expect(409);
      await send('patch', `/requests/${created.id}/items/${created.items[1].id}`, member, { description: 'Still open' }).expect(200);

      await prisma.aidRequest.update({ where: { id: created.id }, data: { status: 'TARGET_MET' } });
      await send('patch', `/requests/${created.id}`, member, { title: 'Too late' }).expect(409);
      await send('post', `/requests/${created.id}/items`, member, food()).expect(409);
    });

    it('lets only the requester edit: 404 for strangers, 403 for a viewer who can’t edit', async () => {
      const { member, coordinator, staff, outsider, active } = await world();
      const mine = (await create(active.id, member).expect(201)).body;
      const ours = (await create(active.id, coordinator, { asOrganization: true }).expect(201)).body;
      await bootstrapAdmin(app).expect(201);
      const systemAdmin = await login(app, testAdmin);

      await send('get', `/requests/${mine.id}`, coordinator).expect(404);
      await send('patch', `/requests/${mine.id}`, coordinator, { title: 'Hijack' }).expect(404);
      await send('get', `/requests/${ours.id}`, outsider).expect(404);

      // STAFF of the requesting organization may read it, not edit it; nor may the system admin.
      await send('get', `/requests/${ours.id}`, staff).expect(200);
      await send('patch', `/requests/${ours.id}`, staff, { title: 'No' }).expect(403);
      await send('get', `/requests/${ours.id}`, systemAdmin).expect(200);
      await send('patch', `/requests/${ours.id}`, systemAdmin, { title: 'No' }).expect(403);

      const added = await send('post', `/requests/${ours.id}/items`, coordinator, { ...food('12'), unit: 'kg' }).expect(201);
      expect(added.body).toMatchObject({ unit: 'kg', targetQuantity: '12', hasContribution: false });
    });

    it('stops edits once the event is no longer active', async () => {
      const { member, active } = await world();
      const created = (await create(active.id, member).expect(201)).body;
      await prisma.event.update({ where: { id: active.id }, data: { status: 'RECOVERY' } });

      await send('patch', `/requests/${created.id}`, member, { title: 'Late' }).expect(409);
    });
  });

  describe('listing', () => {
    it("lists a member's own member requests, and an organization's requests to any of its members", async () => {
      const { member, coordinator, staff, active, partnerOrg } = await world();
      await create(active.id, member).expect(201);
      await create(active.id, coordinator, { asOrganization: true, title: 'Partner shortfall' }).expect(201);
      await create(active.id, coordinator, { title: 'My own need' }).expect(201);

      await expect(send('get', '/requests/mine', member).expect(200)).resolves.toMatchObject({ body: { total: 1 } });
      const own = await send('get', '/requests/mine', coordinator).expect(200);
      expect(own.body.items.map((r: { title: string }) => r.title)).toEqual(['My own need']);
      const org = await send('get', `/organizations/${partnerOrg.id}/requests`, staff).expect(200);
      expect(org.body.items.map((r: { title: string }) => r.title)).toEqual(['Partner shortfall']);
    });
  });

  describe('public view', () => {
    it('shows events with a lead, their organizations and every request’s needs, without private fields', async () => {
      const { admin, member, coordinator, active, leadOrg, partnerOrg } = await world();
      const waiting = await event(admin, [], 'AWAITING_LEAD', 'Not yet public');
      const declined = await prisma.organization.create({ data: { applicantId: admin.accountId, name: 'Declined Org', type: 'NGO', verificationStatus: 'VERIFIED' } });
      await prisma.eventParticipation.create({ data: { eventId: active.id, organizationId: declined.id, invitedById: admin.accountId, role: 'PARTICIPANT', status: 'DECLINED' } });
      await create(active.id, member, { items: [food(), funds()] }).expect(201);
      await create(active.id, coordinator, { asOrganization: true }).expect(201);

      const list = await request(app.getHttpServer()).get(`${API}/public/events`).expect(200);
      expect(list.body).toMatchObject({ total: 1, items: [{ id: active.id, leadOrganization: { id: leadOrg.id, name: 'Lead Org' }, requestCount: 2 }] });

      const detail = await request(app.getHttpServer()).get(`${API}/public/events/${active.id}`).expect(200);
      expect(detail.body.organizations).toEqual([
        { id: leadOrg.id, name: 'Lead Org', type: 'NGO', logoUrl: null, role: 'LEAD' },
        { id: partnerOrg.id, name: 'Partner Org', type: 'NGO', logoUrl: null, role: 'PARTICIPANT' },
      ]);
      expect(detail.body.requests).toHaveLength(2);
      expect(detail.body.requests.map((r: { requester: { type: string } }) => r.requester.type).sort()).toEqual(['MEMBER', 'ORGANIZATION']);
      expect(detail.body.requests[1].items[0]).toMatchObject({ progress: { availableQuantity: '100' } });

      const json = JSON.stringify(detail.body);
      const wallet = await prisma.wallet.findUniqueOrThrow({ where: { accountId: member.accountId } });
      for (const secret of [member.accountId, 'member@example.com', wallet.id, wallet.address, 'submittedBy', 'hasContribution', 'avatarUrl']) {
        expect(json).not.toContain(secret);
      }

      await request(app.getHttpServer()).get(`${API}/public/events/${waiting.id}`).expect(404);
    });

    it('summarises each event: towns, places, what is still needed and item counts, with filters and tab counts', async () => {
      const { admin, member, coordinator, active, partnerOrg } = await world();
      const recovery = await event(admin, [partnerOrg], 'ACTIVE', 'Recovering town');
      await create(active.id, member, { items: [food('100'), { ...food('50'), categoryId: seeded.water, description: 'Bottled water', unit: 'bottle' }] }).expect(201);
      const there = await create(active.id, coordinator, { asOrganization: true, locationId: seeded.darulMakmur }).expect(201);
      await create(recovery.id, member).expect(201);
      await prisma.event.update({ where: { id: recovery.id }, data: { status: 'RECOVERY' } });

      // Partner Org commits all 100 packs at Darul Makmur, so food there no longer needs help but is underway.
      await prisma.commitment.create({ data: { itemId: there.body.items[0].id, contributorOrganizationId: partnerOrg.id, acceptedQuantity: '100' } });

      const all = await request(app.getHttpServer()).get(`${API}/public/events`).expect(200);
      expect(all.body.statusCounts).toEqual({ ACTIVE: 1, PAUSED_AWAITING_LEAD: 0, RECOVERY: 1, CLOSED: 0 });
      const summary = all.body.items.find((e: { id: string }) => e.id === active.id);
      expect(summary).toMatchObject({ featured: false, placeCount: 2, itemCounts: { met: 0, underway: 1, open: 2 } });
      expect(summary.areas.sort()).toEqual(['Bukit Jalil', 'Kuantan']);
      expect(summary.neededCategories).toEqual(['FOOD', 'WATER']);

      const activeOnly = await request(app.getHttpServer()).get(`${API}/public/events?status=ACTIVE`).expect(200);
      expect(activeOnly.body.items.map((e: { id: string }) => e.id)).toEqual([active.id]);

      const water = await request(app.getHttpServer()).get(`${API}/public/events?categories=water`).expect(200);
      expect(water.body).toMatchObject({ total: 1, items: [{ id: active.id }], statusCounts: { ACTIVE: 1, RECOVERY: 0 } });

      const byLead = await request(app.getHttpServer()).get(`${API}/public/events?q=partner`).expect(200);
      expect(byLead.body.items.map((e: { id: string }) => e.id)).toEqual([recovery.id]);

      await request(app.getHttpServer()).get(`${API}/public/events?status=AWAITING_LEAD`).expect(400);
    });

    it('serves the hero: featured events, or the newest active ones when none are featured', async () => {
      const { admin, partnerOrg, leadOrg, active } = await world();
      const newer = await event(admin, [partnerOrg], 'ACTIVE', 'Newer event');
      await event(admin, [leadOrg], 'CLOSED', 'Closed event');

      const fallback = await request(app.getHttpServer()).get(`${API}/public/events/featured`).expect(200);
      expect(fallback.body.source).toBe('NEWEST');
      expect(fallback.body.items.map((e: { id: string }) => e.id)).toEqual([newer.id, active.id]);

      await prisma.event.update({ where: { id: active.id }, data: { featuredAt: new Date() } });
      const featured = await request(app.getHttpServer()).get(`${API}/public/events/featured`).expect(200);
      expect(featured.body).toMatchObject({ source: 'FEATURED', items: [{ id: active.id, featured: true }] });
      expect(featured.body.items).toHaveLength(1);
    });

    it('lists the places of active events for the map, and whether each still needs help', async () => {
      const { admin, member, coordinator, active, partnerOrg } = await world();
      const closed = await event(admin, [partnerOrg], 'ACTIVE', 'Closed event');
      await create(active.id, member).expect(201);
      await create(active.id, member, { title: 'Second request here' }).expect(201);
      const there = await create(active.id, coordinator, { asOrganization: true, locationId: seeded.darulMakmur }).expect(201);
      await create(closed.id, member).expect(201);
      await prisma.event.update({ where: { id: closed.id }, data: { status: 'CLOSED' } });
      await prisma.commitment.create({ data: { itemId: there.body.items[0].id, contributorOrganizationId: partnerOrg.id, acceptedQuantity: '100' } });

      const places = await request(app.getHttpServer()).get(`${API}/public/events/places`).expect(200);
      const byPlace = Object.fromEntries(places.body.items.map((p: { location: { id: string } }) => [p.location.id, p]));
      expect(places.body.items).toHaveLength(2);
      expect(byPlace[seeded.bukitJalil]).toMatchObject({
        location: { name: 'Bukit Jalil National Stadium', area: 'Bukit Jalil', latitude: 3.054722 },
        event: { id: active.id, title: 'Simulated flood relief' },
        requestCount: 2,
        openRequestCount: 2,
        needsHelp: true,
        neededCategories: ['FOOD'],
      });
      expect(byPlace[seeded.darulMakmur]).toMatchObject({ requestCount: 1, needsHelp: false, neededCategories: [] });
      expect(JSON.stringify(places.body)).not.toContain('publicAddress');
    });
  });

  // Appeals (2026-12-01): funds-only requests outside any event.
  describe('appeals', () => {
    const appeal = (who: Session, overrides: object = {}) => send('post', '/appeals', who, body({ title: 'Wheelchair after the flood', items: [funds('1500')], ...overrides }));

    it('lets a member start a funds appeal with no event, and refuses stock items', async () => {
      const member = await person('member');

      const res = await appeal(member).expect(201);
      expect(res.body).toMatchObject({ event: null, requester: { type: 'MEMBER' }, items: [{ type: 'FUNDS', unit: 'TRNSK', targetQuantity: '1500' }] });
      const log = await prisma.activityLog.findFirstOrThrow({ where: { action: 'AID_REQUEST_CREATED' } });
      expect(log.safeAfter).toMatchObject({ eventId: null });

      await appeal(member, { items: [food()] }).expect(400);
      // Editing keeps it funds only, and an appeal has no event to be inactive.
      await send('post', `/requests/${res.body.id}/items`, member, food()).expect(400);
      await send('patch', `/requests/${res.body.id}`, member, { title: 'Wheelchair and cushion' }).expect(200);
    });

    it('lists appeals publicly with their funding, sorted, without event requests or private fields', async () => {
      const { member, coordinator, active } = await world();
      const small = await appeal(member, { title: 'Small', items: [funds('100')] }).expect(201);
      const big = await appeal(coordinator, { title: 'Big', items: [funds('900'), funds('100')] }).expect(201);
      await create(active.id, member, { items: [funds()] }).expect(201);

      const list = await request(app.getHttpServer()).get(`${API}/public/appeals?sort=MOST_NEEDED`).expect(200);
      expect(list.body).toMatchObject({ total: 2, statusCounts: { OPEN: 2, TARGET_MET: 0 }, raised: '0' });
      expect(list.body.items.map((a: { id: string }) => a.id)).toEqual([big.body.id, small.body.id]);
      expect(list.body.items[0]).toMatchObject({ funding: { raised: '0', target: '1000' }, requester: { type: 'MEMBER' } });
      expect(JSON.stringify(list.body)).not.toMatch(/submittedBy|walletId|hasContribution/);

      const search = await request(app.getHttpServer()).get(`${API}/public/appeals?q=sma`).expect(200);
      expect(search.body.items.map((a: { id: string }) => a.id)).toEqual([small.body.id]);

      await request(app.getHttpServer()).get(`${API}/public/appeals/${small.body.id}`).expect(200);
      const eventRequest = await prisma.aidRequest.findFirstOrThrow({ where: { eventId: active.id } });
      await request(app.getHttpServer()).get(`${API}/public/appeals/${eventRequest.id}`).expect(404);
    });
  });
});
