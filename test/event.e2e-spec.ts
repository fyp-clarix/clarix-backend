import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import type { MembershipRole, VerificationStatus } from '../src/generated/prisma/enums.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { API, ORIGIN, bootstrapAdmin, createTestApp, login, register, resetDatabase, seeded, testAdmin } from './e2e/helpers.js';

type Session = { cookie: string; csrfToken: string };
type Person = Session & { accountId: string };

describe('Events (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let admin: Session;

  beforeAll(async () => {
    app = await createTestApp();
    prisma = app.get(PrismaService);
  });

  beforeEach(async () => {
    await resetDatabase(app);
    await bootstrapAdmin(app).expect(201);
    admin = await login(app, testAdmin);
  });

  afterAll(async () => {
    await app.close();
  });

  async function person(name: string): Promise<Person> {
    const email = `${name}@example.com`;
    const created = await register(app, { email, displayName: name }).expect(201);
    return { accountId: created.body.id as string, ...(await login(app, { email })) };
  }

  // Set up directly: applications, approval and members are covered by their own specs.
  async function organization(name: string, members: [Person, MembershipRole][], verificationStatus: VerificationStatus = 'VERIFIED') {
    const org = await prisma.organization.create({
      data: { applicantId: members[0][0].accountId, name, type: 'NGO', verificationStatus },
    });
    for (const [who, role] of members) {
      await prisma.organizationMembership.create({ data: { organizationId: org.id, accountId: who.accountId, role } });
    }
    return org;
  }

  const stock = (organizationId: string, name: string, availableQuantity: string) =>
    prisma.organizationInventory.create({
      data: { organizationId, categoryId: seeded.food, locationId: seeded.bukitJalil, name, unit: 'kg', availableQuantity },
    });

  const send = (method: 'post' | 'get', path: string, { cookie, csrfToken }: Session, body?: object) => {
    const req = request(app.getHttpServer())[method](`${API}${path}`).set('Cookie', cookie);
    return method === 'get' ? req : req.set('Origin', ORIGIN).set('X-CSRF-Token', csrfToken).send(body ?? {});
  };

  const createEvent = async (title = 'Simulated flood relief') =>
    (await send('post', '/admin/events', admin, { title }).expect(201)).body as { id: string; status: string };

  const inviteLead = (eventId: string, organizationId: string, who: Session = admin) =>
    send('post', `/admin/events/${eventId}/lead-invitation`, who, { organizationId });

  const invite = (eventId: string, organizationId: string, who: Session) => send('post', `/events/${eventId}/participants`, who, { organizationId });

  const accept = (orgId: string, participationId: string, who: Session, contributions: object[] = []) =>
    send('post', `/organizations/${orgId}/participations/${participationId}/accept`, who, { contributions });

  const decline = (orgId: string, participationId: string, who: Session) =>
    send('post', `/organizations/${orgId}/participations/${participationId}/decline`, who);

  // An ACTIVE event led by `lead`, a LEAD_COORDINATOR of `leadOrg`.
  async function activeEvent(lead: Person, leadOrgId: string) {
    const event = await createEvent();
    const invitation = await inviteLead(event.id, leadOrgId).expect(201);
    await accept(leadOrgId, invitation.body.id, lead).expect(200);
    return event;
  }

  describe('featuring on the home page', () => {
    const feature = (eventId: string, featured: boolean, who: Session = admin) =>
      request(app.getHttpServer()).put(`${API}/admin/events/${eventId}/featured`).set('Cookie', who.cookie).set('Origin', ORIGIN).set('X-CSRF-Token', who.csrfToken).send({ featured });

    it('lets the system admin feature and unfeature an event with its lead, logging each change once', async () => {
      const lead = await person('lead');
      const leadOrg = await organization('Lead Org', [[lead, 'LEAD_COORDINATOR']]);
      const event = await activeEvent(lead, leadOrg.id);

      const on = await feature(event.id, true).expect(200);
      expect(on.body).toMatchObject({ id: event.id, status: 'ACTIVE', featuredAt: expect.any(String) });
      await feature(event.id, true).expect(200); // already featured: nothing changes
      expect((await feature(event.id, true).expect(200)).body.featuredAt).toBe(on.body.featuredAt);

      await expect(feature(event.id, false).expect(200)).resolves.toMatchObject({ body: { featuredAt: null } });
      const logs = await prisma.activityLog.findMany({ where: { action: 'EVENT_FEATURE_CHANGED' }, orderBy: { occurredAt: 'asc' } });
      expect(logs.map((log) => log.safeAfter)).toEqual([{ featured: true }, { featured: false }]);
    });

    it('refuses an event awaiting its lead, a sixth featured event, a missing event and anyone but the admin', async () => {
      const waiting = await createEvent('Still waiting');
      await feature(waiting.id, true).expect(409);

      const creator = await prisma.account.findFirstOrThrow({ where: { platformRole: 'SYSTEM_ADMIN' } });
      for (let i = 0; i < 5; i++) await prisma.event.create({ data: { createdById: creator.id, title: `Featured ${i}`, status: 'ACTIVE', featuredAt: new Date() } });
      const sixth = await prisma.event.create({ data: { createdById: creator.id, title: 'Sixth', status: 'ACTIVE' } });
      await feature(sixth.id, true).expect(409);

      await feature('019a4b00-0000-7000-8000-00000000ffff', true).expect(404);
      const member = await person('member');
      await feature(sixth.id, false, member).expect(403);
    });
  });

  describe('creating an event and inviting its lead', () => {
    it('lets the system admin create an event awaiting its lead, logged, and refuses anyone else with 403', async () => {
      const member = await person('member');

      const event = await createEvent();

      expect(event).toMatchObject({ status: 'AWAITING_LEAD', title: 'Simulated flood relief', description: null });
      await expect(prisma.activityLog.findMany({ where: { subjectId: event.id } })).resolves.toMatchObject([
        { action: 'EVENT_CREATED', safeAfter: { status: 'AWAITING_LEAD' } },
      ]);
      await send('post', '/admin/events', member, { title: 'Not allowed' }).expect(403);
      await send('get', '/admin/events', member).expect(403);
      await expect(send('get', '/admin/events', admin).expect(200)).resolves.toMatchObject({ body: { total: 1 } });
    });

    // Checklist test 5 (lead side).
    it('invites only a verified organization, one pending lead invitation at a time', async () => {
      const a = await person('a');
      const b = await person('b');
      const pending = await person('pending');
      const orgA = await organization('Org A', [[a, 'LEAD_COORDINATOR']]);
      const orgB = await organization('Org B', [[b, 'LEAD_COORDINATOR']]);
      const unverified = await organization('Unverified', [[pending, 'ORG_ADMIN']], 'PENDING');
      const event = await createEvent();

      await inviteLead(event.id, unverified.id).expect(400);
      await inviteLead(event.id, '019a4b00-0000-7000-8000-00000000ffff').expect(400);
      const first = await inviteLead(event.id, orgA.id).expect(201);
      expect(first.body).toMatchObject({ role: 'LEAD', status: 'PENDING', organization: { id: orgA.id } });
      await inviteLead(event.id, orgB.id).expect(409);
      await expect(send('get', '/admin/events', admin).expect(200)).resolves.toMatchObject({
        body: { items: [{ id: event.id, pendingLead: { organizationId: orgA.id, organizationName: 'Org A' } }] },
      });

      // Once declined, the admin may invite another organization.
      await decline(orgA.id, first.body.id, a).expect(200);
      await expect(send('get', '/admin/events', admin).expect(200)).resolves.toMatchObject({ body: { items: [{ pendingLead: null }] } });
      await inviteLead(event.id, orgB.id).expect(201);
      await inviteLead('019a4b00-0000-7000-8000-00000000ffff', orgB.id).expect(404);
    });
  });

  describe('accepting leadership', () => {
    // Checklist test 1.
    it('activates the event and records the named lead atomically, logged under one correlation id', async () => {
      const lead = await person('lead');
      const org = await organization('Lead Org', [[lead, 'LEAD_COORDINATOR']]);
      const event = await createEvent();
      const invitation = await inviteLead(event.id, org.id).expect(201);

      const res = await accept(org.id, invitation.body.id, lead).expect(200);

      expect(res.body).toMatchObject({ status: 'ACTIVE', role: 'LEAD' });
      await expect(prisma.event.findUniqueOrThrow({ where: { id: event.id } })).resolves.toMatchObject({ status: 'ACTIVE' });
      await expect(prisma.eventParticipation.findUniqueOrThrow({ where: { id: invitation.body.id } })).resolves.toMatchObject({
        acceptedById: lead.accountId,
        acceptedLeadId: lead.accountId,
      });

      const [accepted, activated] = await Promise.all([
        prisma.activityLog.findFirstOrThrow({ where: { action: 'EVENT_INVITATION_ACCEPTED' } }),
        prisma.activityLog.findFirstOrThrow({ where: { action: 'EVENT_ACTIVATED' } }),
      ]);
      expect(activated).toMatchObject({ subjectId: event.id, safeAfter: { status: 'ACTIVE', leadOrganizationId: org.id, leadAccountId: lead.accountId } });
      expect(accepted.correlationId).toBe(activated.correlationId);
    });

    it('leaves exactly one lead when two LEAD_COORDINATORs accept at once', async () => {
      const first = await person('first');
      const second = await person('second');
      const org = await organization('Lead Org', [[first, 'LEAD_COORDINATOR'], [second, 'LEAD_COORDINATOR']]);
      const event = await createEvent();
      const invitation = await inviteLead(event.id, org.id).expect(201);

      const statuses = (await Promise.all([accept(org.id, invitation.body.id, first), accept(org.id, invitation.body.id, second)])).map((r) => r.status);

      expect(statuses.sort((a, b) => a - b)).toEqual([200, 409]);
      await expect(prisma.eventParticipation.count({ where: { eventId: event.id, role: 'LEAD', status: 'ACTIVE' } })).resolves.toBe(1);
      await expect(prisma.activityLog.count({ where: { action: 'EVENT_ACTIVATED' } })).resolves.toBe(1);
    });

    // Checklist test 2.
    // An ORG_ADMIN may do whatever a LEAD_COORDINATOR may (2026-12-14), accepting leadership included.
    it('denies a COORDINATOR accepting leadership with 403, and lets an ORG_ADMIN accept', async () => {
      const coordinator = await person('coordinator');
      const orgAdmin = await person('orgadmin');
      const org = await organization('Lead Org', [[orgAdmin, 'ORG_ADMIN'], [coordinator, 'COORDINATOR']]);
      const event = await createEvent();
      const invitation = await inviteLead(event.id, org.id).expect(201);

      await accept(org.id, invitation.body.id, coordinator).expect(403);
      await expect(prisma.event.findUniqueOrThrow({ where: { id: event.id } })).resolves.toMatchObject({ status: 'AWAITING_LEAD' });
      await accept(org.id, invitation.body.id, orgAdmin).expect(200);
      await expect(prisma.event.findUniqueOrThrow({ where: { id: event.id } })).resolves.toMatchObject({ status: 'ACTIVE' });
    });

    // Checklist test 7.
    it('denies an INACTIVE member accepting on the organization’s behalf with 403', async () => {
      const former = await person('former');
      const current = await person('current');
      const org = await organization('Lead Org', [[current, 'ORG_ADMIN']]);
      await prisma.organizationMembership.create({
        data: { organizationId: org.id, accountId: former.accountId, role: 'LEAD_COORDINATOR', status: 'INACTIVE', endedAt: new Date() },
      });
      const event = await createEvent();
      const invitation = await inviteLead(event.id, org.id).expect(201);

      await accept(org.id, invitation.body.id, former).expect(403);
      await decline(org.id, invitation.body.id, former).expect(403);
      await expect(prisma.eventParticipation.findUniqueOrThrow({ where: { id: invitation.body.id } })).resolves.toMatchObject({ status: 'PENDING' });
    });
  });

  describe('inviting participants', () => {
    // Checklist test 4.
    it('lets any LEAD_COORDINATOR of the lead organization invite, but not a COORDINATOR of it, another organization or the system admin', async () => {
      const lead = await person('lead');
      const otherLead = await person('otherlead');
      const partner = await person('partner');
      const coordinator = await person('coordinator');
      const leadOrg = await organization('Lead Org', [[lead, 'LEAD_COORDINATOR'], [otherLead, 'LEAD_COORDINATOR'], [coordinator, 'COORDINATOR']]);
      const partnerOrg = await organization('Partner Org', [[partner, 'ORG_ADMIN']]);
      const event = await activeEvent(lead, leadOrg.id);

      await invite(event.id, partnerOrg.id, coordinator).expect(403);
      await invite(event.id, partnerOrg.id, admin).expect(403);
      await invite(event.id, partnerOrg.id, partner).expect(403);

      // Not the account that accepted leadership, but a LEAD_COORDINATOR of the lead organization.
      const res = await invite(event.id, partnerOrg.id, otherLead).expect(201);
      expect(res.body).toMatchObject({ role: 'PARTICIPANT', status: 'PENDING', organization: { id: partnerOrg.id } });
      await expect(prisma.activityLog.findFirstOrThrow({ where: { subjectId: res.body.id } })).resolves.toMatchObject({
        action: 'EVENT_INVITATION_SENT',
        actorId: otherLead.accountId,
      });
    });

    it('takes lead powers away once the member is no longer an active LEAD_COORDINATOR', async () => {
      const lead = await person('lead');
      const partner = await person('partner');
      const leadOrg = await organization('Lead Org', [[lead, 'LEAD_COORDINATOR']]);
      const partnerOrg = await organization('Partner Org', [[partner, 'ORG_ADMIN']]);
      const event = await activeEvent(lead, leadOrg.id);

      await prisma.organizationMembership.updateMany({ where: { accountId: lead.accountId }, data: { role: 'COORDINATOR' } });

      await invite(event.id, partnerOrg.id, lead).expect(403);
    });

    // Checklist test 5 (participant side).
    it('refuses an unverified organization (400) and one already invited or taking part (409)', async () => {
      const lead = await person('lead');
      const partner = await person('partner');
      const pending = await person('pending');
      const leadOrg = await organization('Lead Org', [[lead, 'LEAD_COORDINATOR']]);
      const partnerOrg = await organization('Partner Org', [[partner, 'ORG_ADMIN']]);
      const unverified = await organization('Unverified', [[pending, 'ORG_ADMIN']], 'PENDING');
      const event = await activeEvent(lead, leadOrg.id);

      await invite(event.id, unverified.id, lead).expect(400);
      await invite(event.id, partnerOrg.id, lead).expect(201);
      await invite(event.id, partnerOrg.id, lead).expect(409);
      await invite(event.id, leadOrg.id, lead).expect(409);
    });

    // Checklist test 3.
    it('gives a non-invited organization no way in: its accept is 404 and the event is hidden from it', async () => {
      const lead = await person('lead');
      const partner = await person('partner');
      const outsider = await person('outsider');
      const leadOrg = await organization('Lead Org', [[lead, 'LEAD_COORDINATOR']]);
      const partnerOrg = await organization('Partner Org', [[partner, 'ORG_ADMIN']]);
      const outsiderOrg = await organization('Outsider Org', [[outsider, 'ORG_ADMIN']]);
      const event = await activeEvent(lead, leadOrg.id);
      const invitation = await invite(event.id, partnerOrg.id, lead).expect(201);

      // Its own organization route: the invitation isn't its organization's. Another organization's route: not a member.
      await accept(outsiderOrg.id, invitation.body.id, outsider).expect(404);
      await accept(partnerOrg.id, invitation.body.id, outsider).expect(403);
      await send('get', `/events/${event.id}`, outsider).expect(404);
      await expect(send('get', `/organizations/${outsiderOrg.id}/participations`, outsider).expect(200)).resolves.toMatchObject({
        body: { total: 0 },
      });
      await expect(prisma.eventParticipation.findUniqueOrThrow({ where: { id: invitation.body.id } })).resolves.toMatchObject({ status: 'PENDING' });
    });

    it('lets an invited organization decline, after which the invitation cannot be accepted', async () => {
      const lead = await person('lead');
      const partner = await person('partner');
      const leadOrg = await organization('Lead Org', [[lead, 'LEAD_COORDINATOR']]);
      const partnerOrg = await organization('Partner Org', [[partner, 'ORG_ADMIN']]);
      const event = await activeEvent(lead, leadOrg.id);
      const invitation = await invite(event.id, partnerOrg.id, lead).expect(201);

      await expect(decline(partnerOrg.id, invitation.body.id, partner).expect(200)).resolves.toMatchObject({ body: { status: 'DECLINED' } });
      await accept(partnerOrg.id, invitation.body.id, partner).expect(409);

      // A declined organization may be invited again.
      await invite(event.id, partnerOrg.id, lead).expect(201);
    });
  });

  describe('declaring stock', () => {
    // Checklist test 6.
    it('moves the declared quantities out of inventory into contributions, logged under one correlation id', async () => {
      const lead = await person('lead');
      const partner = await person('partner');
      const leadOrg = await organization('Lead Org', [[lead, 'LEAD_COORDINATOR']]);
      const partnerOrg = await organization('Partner Org', [[partner, 'ORG_ADMIN']]);
      const rice = await stock(partnerOrg.id, 'Rice', '120.5');
      const flour = await stock(partnerOrg.id, 'Flour', '50');
      const event = await activeEvent(lead, leadOrg.id);
      const invitation = await invite(event.id, partnerOrg.id, lead).expect(201);

      await accept(partnerOrg.id, invitation.body.id, partner, [
        { inventoryId: rice.id, quantity: '20.250' },
        { inventoryId: flour.id, quantity: '50' },
      ]).expect(200);

      const inventory = await prisma.organizationInventory.findMany({ where: { organizationId: partnerOrg.id }, orderBy: { name: 'asc' } });
      expect(inventory.map((r) => [r.name, r.availableQuantity.toString()])).toEqual([['Flour', '0'], ['Rice', '100.25']]);

      const contributions = await prisma.eventStockContribution.findMany({ where: { participationId: invitation.body.id }, orderBy: { contributedQuantity: 'asc' } });
      expect(contributions.map((c) => [c.inventoryId, c.contributedQuantity.toString(), c.remainingQuantity.toString()])).toEqual([
        [rice.id, '20.25', '20.25'],
        [flour.id, '50', '50'],
      ]);

      // The event shows where each stock line is held, as a point for the allocation map (2026-12-16).
      const place = await prisma.location.findUniqueOrThrow({ where: { id: seeded.bukitJalil } });
      const detail = await send('get', `/events/${event.id}`, partner).expect(200);
      const mine = detail.body.participations.find((p: { id: string }) => p.id === invitation.body.id);
      expect(mine.contributions.map((c: { inventory: { location: object } }) => c.inventory.location)).toEqual(
        Array(2).fill({ id: place.id, name: place.name, latitude: place.latitude.toNumber(), longitude: place.longitude.toNumber() }),
      );
      expect(mine).toHaveProperty('site');

      const logs = await prisma.activityLog.findMany({ where: { action: { in: ['EVENT_INVITATION_ACCEPTED', 'EVENT_STOCK_CONTRIBUTED', 'INVENTORY_UPDATED'] }, actorId: partner.accountId } });
      expect(logs).toHaveLength(5);
      expect(new Set(logs.map((l) => l.correlationId)).size).toBe(1);
    });

    // 2026-12-14: an organization taking part may declare more stock later, while the event is active.
    it('lets a taking-part organization declare more stock after accepting', async () => {
      const lead = await person('lead');
      const partner = await person('partner');
      const outsider = await person('outsider');
      const leadOrg = await organization('Lead Org', [[lead, 'LEAD_COORDINATOR']]);
      const partnerOrg = await organization('Partner Org', [[partner, 'ORG_ADMIN']]);
      const outsiderOrg = await organization('Outsider Org', [[outsider, 'ORG_ADMIN']]);
      const rice = await stock(partnerOrg.id, 'Rice', '100');
      const event = await activeEvent(lead, leadOrg.id);
      const invitation = await invite(event.id, partnerOrg.id, lead).expect(201);
      const more = (orgId: string, who: Session, contributions: object[]) =>
        send('post', `/organizations/${orgId}/participations/${invitation.body.id}/contributions`, who, { contributions });

      // Not before accepting, and never for another organization's participation.
      await more(partnerOrg.id, partner, [{ inventoryId: rice.id, quantity: '10' }]).expect(409);
      await accept(partnerOrg.id, invitation.body.id, partner, [{ inventoryId: rice.id, quantity: '30' }]).expect(200);
      await more(outsiderOrg.id, outsider, [{ inventoryId: rice.id, quantity: '10' }]).expect(404);
      await more(partnerOrg.id, partner, []).expect(400);
      await more(partnerOrg.id, partner, [{ inventoryId: rice.id, quantity: '70.001' }]).expect(409);

      await more(partnerOrg.id, partner, [{ inventoryId: rice.id, quantity: '20' }]).expect(200);
      const rows = await prisma.eventStockContribution.findMany({ where: { participationId: invitation.body.id }, orderBy: { createdAt: 'asc' } });
      expect(rows.map((c) => c.contributedQuantity.toString())).toEqual(['30', '20']);
      expect((await prisma.organizationInventory.findUniqueOrThrow({ where: { id: rice.id } })).availableQuantity.toString()).toBe('50');
      expect(await prisma.activityLog.count({ where: { action: 'EVENT_STOCK_CONTRIBUTED', actorId: partner.accountId } })).toBe(2);
    });

    it('refuses too much stock with 409 and rolls the whole acceptance back', async () => {
      const lead = await person('lead');
      const partner = await person('partner');
      const leadOrg = await organization('Lead Org', [[lead, 'LEAD_COORDINATOR']]);
      const partnerOrg = await organization('Partner Org', [[partner, 'ORG_ADMIN']]);
      const rice = await stock(partnerOrg.id, 'Rice', '100');
      const flour = await stock(partnerOrg.id, 'Flour', '10');
      const event = await activeEvent(lead, leadOrg.id);
      const invitation = await invite(event.id, partnerOrg.id, lead).expect(201);

      const res = await accept(partnerOrg.id, invitation.body.id, partner, [
        { inventoryId: rice.id, quantity: '30' },
        { inventoryId: flour.id, quantity: '10.001' },
      ]).expect(409);

      expect(res.body.message).toBe('Not enough Flour: 10 kg available');
      await expect(prisma.eventParticipation.findUniqueOrThrow({ where: { id: invitation.body.id } })).resolves.toMatchObject({ status: 'PENDING' });
      expect((await prisma.organizationInventory.findUniqueOrThrow({ where: { id: rice.id } })).availableQuantity.toString()).toBe('100');
      await expect(prisma.eventStockContribution.count()).resolves.toBe(0);
    });

    it('rejects another organization’s inventory row, a repeated row and a zero quantity with 400', async () => {
      const lead = await person('lead');
      const partner = await person('partner');
      const leadOrg = await organization('Lead Org', [[lead, 'LEAD_COORDINATOR']]);
      const partnerOrg = await organization('Partner Org', [[partner, 'ORG_ADMIN']]);
      const theirs = await stock(leadOrg.id, 'Rice', '100');
      const mine = await stock(partnerOrg.id, 'Rice', '100');
      const event = await activeEvent(lead, leadOrg.id);
      const invitation = await invite(event.id, partnerOrg.id, lead).expect(201);

      const unknown = await accept(partnerOrg.id, invitation.body.id, partner, [{ inventoryId: theirs.id, quantity: '1' }]).expect(400);
      expect(unknown.body.message).toBe('Unknown inventory row');
      await accept(partnerOrg.id, invitation.body.id, partner, [
        { inventoryId: mine.id, quantity: '1' },
        { inventoryId: mine.id, quantity: '2' },
      ]).expect(400);
      await accept(partnerOrg.id, invitation.body.id, partner, [{ inventoryId: mine.id, quantity: '0' }]).expect(400);
      await expect(prisma.eventStockContribution.count()).resolves.toBe(0);
    });
  });

  // Checklist test 8: the reference journey from the slice definition.
  it('reaches an active event with two organizations and declared stock, visible to both and to the admin', async () => {
    const lead = await person('lead');
    const partner = await person('partner');
    const outsider = await person('outsider');
    const leadOrg = await organization('Lead Org', [[lead, 'LEAD_COORDINATOR']]);
    const partnerOrg = await organization('Partner Org', [[partner, 'ORG_ADMIN']]);
    await organization('Outsider Org', [[outsider, 'ORG_ADMIN']]);
    const leadRice = await stock(leadOrg.id, 'Rice', '200');
    const partnerRice = await stock(partnerOrg.id, 'Rice', '80');

    const event = await createEvent('Simulated flood relief: Kota Bharu');
    const leadInvitation = await inviteLead(event.id, leadOrg.id).expect(201);
    await expect(send('get', `/organizations/${leadOrg.id}/participations`, lead).expect(200)).resolves.toMatchObject({
      body: { total: 1, items: [{ status: 'PENDING', role: 'LEAD', event: { id: event.id, status: 'AWAITING_LEAD' } }] },
    });
    await accept(leadOrg.id, leadInvitation.body.id, lead, [{ inventoryId: leadRice.id, quantity: '100' }]).expect(200);
    const partnerInvitation = await invite(event.id, partnerOrg.id, lead).expect(201);

    // Invited but not yet accepted: the partner can already see the event to decide.
    await send('get', `/events/${event.id}`, partner).expect(200);
    await accept(partnerOrg.id, partnerInvitation.body.id, partner, [{ inventoryId: partnerRice.id, quantity: '80' }]).expect(200);

    for (const viewer of [admin, lead, partner]) {
      const res = await send('get', `/events/${event.id}`, viewer).expect(200);
      expect(res.body).toMatchObject({
        event: { id: event.id, status: 'ACTIVE' },
        lead: { organizationId: leadOrg.id, organizationName: 'Lead Org', accountId: lead.accountId, displayName: 'lead' },
        participations: [
          { role: 'LEAD', status: 'ACTIVE', organization: { id: leadOrg.id }, contributions: [{ inventory: { id: leadRice.id, name: 'Rice' }, contributedQuantity: '100', remainingQuantity: '100' }] },
          { role: 'PARTICIPANT', status: 'ACTIVE', organization: { id: partnerOrg.id }, contributions: [{ contributedQuantity: '80' }] },
        ],
      });
    }
    await send('get', `/events/${event.id}`, outsider).expect(404);
    await request(app.getHttpServer()).get(`${API}/events/${event.id}`).expect(401);
  });
});
