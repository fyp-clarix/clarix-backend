import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { API, ORIGIN, bootstrapAdmin, createTestApp, login, register, resetDatabase, testAdmin } from './e2e/helpers.js';

type Session = { cookie: string; csrfToken: string };

const application = {
  name: 'Pertubuhan Bantuan Contoh',
  type: 'NGO',
  verificationEvidenceRef: 'Synthetic ROS registration PPM-001-10-01012020',
};

describe('Organizations (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;

  beforeAll(async () => {
    app = await createTestApp();
    prisma = app.get(PrismaService);
  });

  beforeEach(async () => {
    await resetDatabase(app);
  });

  afterAll(async () => {
    await app.close();
  });

  const apply = ({ cookie, csrfToken }: Session, body: object = application) =>
    request(app.getHttpServer())
      .post(`${API}/organizations`)
      .set('Cookie', cookie)
      .set('Origin', ORIGIN)
      .set('X-CSRF-Token', csrfToken)
      .send(body);

  async function signedInMember() {
    const created = await register(app).expect(201);
    const session = await login(app);
    return { accountId: created.body.id as string, ...session };
  }

  describe('apply', () => {
    it('creates a PENDING application and logs it without the evidence reference', async () => {
      const member = await signedInMember();

      const res = await apply(member).expect(201);

      expect(res.body).toMatchObject({
        ...application,
        verificationStatus: 'PENDING',
        reviewReason: null,
        reviewedAt: null,
      });
      expect(typeof res.body.createdAt).toBe('string');

      const log = await prisma.activityLog.findMany({ where: { subjectId: res.body.id } });
      expect(log).toMatchObject([
        { action: 'ORGANIZATION_APPLIED', actorId: member.accountId, safeAfter: { type: 'NGO', verificationStatus: 'PENDING' } },
      ]);
      expect(JSON.stringify(log)).not.toContain(application.verificationEvidenceRef);
    });

    it('refuses a second PENDING application with 409', async () => {
      const member = await signedInMember();
      await apply(member).expect(201);

      await apply(member, { ...application, name: 'Another Org' }).expect(409);
      await expect(prisma.organization.count()).resolves.toBe(1);
    });

    it('refuses an account that already has an active membership with 409', async () => {
      const member = await signedInMember();
      const existing = await prisma.organization.create({
        data: { applicantId: member.accountId, name: 'Existing Org', type: 'NGO', verificationStatus: 'VERIFIED' },
      });
      await prisma.organizationMembership.create({
        data: { organizationId: existing.id, accountId: member.accountId, role: 'STAFF' },
      });

      await apply(member).expect(409);
    });

    it('rejects a client-supplied status or a missing evidence reference with 400', async () => {
      const member = await signedInMember();

      await apply(member, { ...application, verificationStatus: 'VERIFIED' }).expect(400);
      await apply(member, { name: application.name, type: application.type }).expect(400);
      await expect(prisma.organization.count()).resolves.toBe(0);
    });

    it('requires a session', async () => {
      await request(app.getHttpServer()).post(`${API}/organizations`).set('Origin', ORIGIN).send(application).expect(401);
    });
  });

  describe('my application', () => {
    const mine = ({ cookie }: Session) =>
      request(app.getHttpServer()).get(`${API}/organizations/applications/mine`).set('Cookie', cookie);

    it('is 404 before applying', async () => {
      await mine(await signedInMember()).expect(404);
    });

    it('returns the latest application with its review reason', async () => {
      const member = await signedInMember();
      await prisma.organization.create({
        data: {
          applicantId: member.accountId,
          name: 'First Try',
          type: 'NGO',
          verificationStatus: 'REJECTED',
          reviewReason: 'Registration reference not found',
          reviewedAt: new Date(),
          createdAt: new Date(Date.now() - 60_000),
        },
      });
      const second = await apply(member).expect(201);

      const res = await mine(member).expect(200);
      expect(res.body).toMatchObject({ id: second.body.id, verificationStatus: 'PENDING' });
      expect(res.headers['cache-control']).toBe('no-store');
    });
  });

  describe('review', () => {
    const post = (path: string, { cookie, csrfToken }: Session, body: object) =>
      request(app.getHttpServer())
        .post(`${API}/admin/organizations/${path}`)
        .set('Cookie', cookie)
        .set('Origin', ORIGIN)
        .set('X-CSRF-Token', csrfToken)
        .send(body);
    const approve = (id: string, session: Session, reason = 'Registration reference checked') =>
      post(`${id}/approve`, session, { reason });
    const reject = (id: string, session: Session, reason = 'Registration reference not found') =>
      post(`${id}/reject`, session, { reason });

    // Bootstrapping writes the admin's own ACCOUNT_REGISTERED row, so review assertions skip Account subjects.
    async function signedInAdmin() {
      const created = await bootstrapAdmin(app).expect(201);
      const session = await login(app, testAdmin);
      return { accountId: created.body.id as string, ...session };
    }

    async function pendingApplication() {
      const member = await signedInMember();
      const res = await apply(member).expect(201);
      return { member, orgId: res.body.id as string };
    }

    it('lists PENDING applications by default, with the applicant but no phone', async () => {
      const admin = await signedInAdmin();
      const { orgId } = await pendingApplication();

      const res = await request(app.getHttpServer())
        .get(`${API}/admin/organizations`)
        .set('Cookie', admin.cookie)
        .expect(200);

      expect(res.headers['cache-control']).toBe('no-store');
      expect(res.body).toMatchObject({ total: 1, items: [{ id: orgId, verificationStatus: 'PENDING', applicant: { email: 'member@example.com' } }] });
      expect(res.body.items[0].applicant).not.toHaveProperty('phone');
    });

    // Checklist test 1.
    it('approval verifies the organization, makes the applicant ORG_ADMIN and logs both with one correlation id', async () => {
      const admin = await signedInAdmin();
      const { member, orgId } = await pendingApplication();

      await approve(orgId, admin).expect(204);

      const organization = await prisma.organization.findUniqueOrThrow({ where: { id: orgId } });
      expect(organization).toMatchObject({ verificationStatus: 'VERIFIED', reviewReason: 'Registration reference checked' });
      expect(organization.reviewedAt).toBeInstanceOf(Date);

      const membership = await prisma.organizationMembership.findFirstOrThrow({ where: { accountId: member.accountId } });
      expect(membership).toMatchObject({ organizationId: orgId, role: 'ORG_ADMIN', status: 'ACTIVE' });

      const logs = await prisma.activityLog.findMany({ where: { actorId: admin.accountId, subjectType: { not: 'Account' } } });
      expect(logs.map((l) => l.action).sort()).toEqual(['MEMBERSHIP_ADDED', 'ORGANIZATION_APPROVED']);
      expect(logs[0].correlationId).not.toBeNull();
      expect(logs[0].correlationId).toBe(logs[1].correlationId);
      expect(logs.find((l) => l.action === 'ORGANIZATION_APPROVED')?.reason).toBe('Registration reference checked');

      const me = await request(app.getHttpServer()).get(`${API}/auth/me`).set('Cookie', member.cookie).expect(200);
      expect(me.body.membership).toMatchObject({ organizationId: orgId, role: 'ORG_ADMIN' });
    });

    it('is 404 for an unknown id, 409 once reviewed, and 400 without a reason', async () => {
      const admin = await signedInAdmin();
      const { orgId } = await pendingApplication();

      await approve('019a4b00-0000-7000-8000-00000000ffff', admin).expect(404);
      await approve(orgId, admin, '   ').expect(400);
      await approve(orgId, admin).expect(204);
      await approve(orgId, admin).expect(409);
      await reject(orgId, admin).expect(409);
      await expect(prisma.organizationMembership.count()).resolves.toBe(1);
    });

    // Checklist test 3: the applicant gained an active membership elsewhere after applying.
    it('refuses approval and rolls everything back when the applicant joined another organization', async () => {
      const admin = await signedInAdmin();
      const { member, orgId } = await pendingApplication();
      const other = await prisma.organization.create({
        data: { applicantId: admin.accountId, name: 'Other Org', type: 'NGO', verificationStatus: 'VERIFIED' },
      });
      await prisma.organizationMembership.create({ data: { organizationId: other.id, accountId: member.accountId, role: 'STAFF' } });

      await approve(orgId, admin).expect(409);

      const organization = await prisma.organization.findUniqueOrThrow({ where: { id: orgId } });
      expect(organization).toMatchObject({ verificationStatus: 'PENDING', reviewReason: null, reviewedAt: null });
      await expect(prisma.activityLog.count({ where: { actorId: admin.accountId, subjectType: { not: 'Account' } } })).resolves.toBe(0);
    });

    it('rejection records the reason, creates no membership, and lets the applicant apply again', async () => {
      const admin = await signedInAdmin();
      const { member, orgId } = await pendingApplication();

      await reject(orgId, admin).expect(204);

      const mine = await request(app.getHttpServer())
        .get(`${API}/organizations/applications/mine`)
        .set('Cookie', member.cookie)
        .expect(200);
      expect(mine.body).toMatchObject({ verificationStatus: 'REJECTED', reviewReason: 'Registration reference not found' });
      await expect(prisma.organizationMembership.count()).resolves.toBe(0);
      await expect(prisma.activityLog.findMany({ where: { actorId: admin.accountId, subjectType: { not: 'Account' } } })).resolves.toMatchObject([
        { action: 'ORGANIZATION_REJECTED', reason: 'Registration reference not found' },
      ]);

      await apply(member, { ...application, name: 'Second Try' }).expect(201);
    });

    // Checklist test 2: neither a MEMBER nor an organization member may review.
    it('denies review to a MEMBER and to an organization member with 403', async () => {
      const { member, orgId } = await pendingApplication();

      await register(app, { email: 'orgadmin@example.com' }).expect(201);
      const orgAdmin = await login(app, { email: 'orgadmin@example.com' });
      const orgAdminId = (await prisma.account.findUniqueOrThrow({ where: { email: 'orgadmin@example.com' } })).id;
      const own = await prisma.organization.create({
        data: { applicantId: orgAdminId, name: 'Own Org', type: 'NGO', verificationStatus: 'VERIFIED' },
      });
      await prisma.organizationMembership.create({ data: { organizationId: own.id, accountId: orgAdminId, role: 'ORG_ADMIN' } });

      for (const session of [member, orgAdmin]) {
        await approve(orgId, session).expect(403);
        await reject(orgId, session).expect(403);
        await request(app.getHttpServer()).get(`${API}/admin/organizations`).set('Cookie', session.cookie).expect(403);
      }
      await expect(prisma.organization.findUniqueOrThrow({ where: { id: orgId } })).resolves.toMatchObject({ verificationStatus: 'PENDING' });
    });
  });

  // Checklist test 8: the public list shows only VERIFIED organizations, without private fields.
  describe('public list', () => {
    it('shows only VERIFIED organizations with public fields, signed out', async () => {
      const member = await signedInMember();
      const base = { applicantId: member.accountId, type: 'NGO' as const, verificationEvidenceRef: 'private-ref' };
      await prisma.organization.createMany({
        data: [
          { ...base, name: 'Verified B', verificationStatus: 'VERIFIED', reviewReason: 'private reason' },
          { ...base, name: 'Verified A', verificationStatus: 'VERIFIED' },
          { ...base, name: 'Rejected', verificationStatus: 'REJECTED' },
          { ...base, name: 'Suspended', verificationStatus: 'SUSPENDED' },
        ],
      });
      await apply(member, { ...application, name: 'Pending' }).expect(201);

      const res = await request(app.getHttpServer()).get(`${API}/organizations`).expect(200);

      expect(res.body.total).toBe(2);
      expect(res.body.items.map((o: { name: string }) => o.name)).toEqual(['Verified A', 'Verified B']);
      for (const item of res.body.items) {
        expect(Object.keys(item).sort()).toEqual(['activeEvents', 'eventsJoined', 'eventsLed', 'id', 'logoUrl', 'missionsCompleted', 'name', 'type', 'verifiedAt']);
      }
      expect(JSON.stringify(res.body)).not.toMatch(/private|applicant|evidence/);
    });

    it('pages with limit and offset', async () => {
      const member = await signedInMember();
      await prisma.organization.createMany({
        data: ['A', 'B', 'C'].map((name) => ({ applicantId: member.accountId, name, type: 'NGO' as const, verificationStatus: 'VERIFIED' as const })),
      });

      const res = await request(app.getHttpServer()).get(`${API}/organizations?limit=1&offset=1`).expect(200);
      expect(res.body).toMatchObject({ total: 3, limit: 1, offset: 1, items: [{ name: 'B' }] });
    });

    it('counts events and active events, sorts the most active first and filters by type', async () => {
      const member = await signedInMember();
      const [busy, quiet, agency] = await Promise.all(
        [
          { name: 'Busy', type: 'NGO' as const },
          { name: 'Quiet', type: 'NGO' as const },
          { name: 'Agency', type: 'GOVERNMENT_AGENCY' as const },
        ].map((org) => prisma.organization.create({ data: { ...org, applicantId: member.accountId, verificationStatus: 'VERIFIED', reviewedAt: new Date() } })),
      );
      const live = await prisma.event.create({ data: { createdById: member.accountId, title: 'Flood', status: 'ACTIVE' } });
      const closed = await prisma.event.create({ data: { createdById: member.accountId, title: 'Old flood', status: 'CLOSED' } });
      const join = (eventId: string, organizationId: string, role: 'LEAD' | 'PARTICIPANT') =>
        prisma.eventParticipation.create({ data: { eventId, organizationId, invitedById: member.accountId, role, status: 'ACTIVE', acceptedAt: new Date() } });
      await join(live.id, busy.id, 'LEAD');
      await join(closed.id, busy.id, 'PARTICIPANT');
      await join(closed.id, quiet.id, 'LEAD');

      const res = await request(app.getHttpServer()).get(`${API}/organizations?sort=ACTIVE`).expect(200);
      expect(res.body.items.map((o: { name: string }) => o.name)).toEqual(['Busy', 'Agency', 'Quiet']);
      expect(res.body.items[0]).toMatchObject({ id: busy.id, eventsLed: 1, eventsJoined: 1, activeEvents: 1, missionsCompleted: 0, verifiedAt: expect.any(String) });
      expect(res.body.totals).toEqual({ verified: 3, activeNow: 1, missionsCompleted: 0 });

      const agencies = await request(app.getHttpServer()).get(`${API}/organizations?type=GOVERNMENT_AGENCY`).expect(200);
      expect(agencies.body).toMatchObject({ total: 1, items: [{ id: agency.id }], totals: { verified: 3 } });
    });
  });
});
