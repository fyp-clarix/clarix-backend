import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { OrganizationService } from '../src/features/organization/organization.service.js';
import { API, ORIGIN, createTestApp, login, register, resetDatabase } from './e2e/helpers.js';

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

  // Calls the service directly until the admin/organizations controller exists; move these to HTTP then.
  describe('approve (service)', () => {
    const service = () => app.get(OrganizationService);

    async function pendingApplication() {
      const member = await signedInMember();
      const res = await apply(member).expect(201);
      return { member, orgId: res.body.id as string };
    }

    async function adminId() {
      const admin = await prisma.account.create({
        data: { email: 'reviewer@example.com', passwordHash: '$argon2id$x', displayName: 'Reviewer', platformRole: 'SYSTEM_ADMIN' },
      });
      return admin.id;
    }

    // Checklist test 1.
    it('verifies the organization, makes the applicant ORG_ADMIN and logs both with one correlation id', async () => {
      const { member, orgId } = await pendingApplication();
      const actorId = await adminId();

      await service().approve(actorId, orgId, 'Registration reference checked');

      const organization = await prisma.organization.findUniqueOrThrow({ where: { id: orgId } });
      expect(organization).toMatchObject({ verificationStatus: 'VERIFIED', reviewReason: 'Registration reference checked' });
      expect(organization.reviewedAt).toBeInstanceOf(Date);

      const membership = await prisma.organizationMembership.findFirstOrThrow({ where: { accountId: member.accountId } });
      expect(membership).toMatchObject({ organizationId: orgId, role: 'ORG_ADMIN', status: 'ACTIVE' });

      const logs = await prisma.activityLog.findMany({ where: { actorId }, orderBy: { occurredAt: 'asc' } });
      expect(logs.map((l) => l.action).sort()).toEqual(['MEMBERSHIP_ADDED', 'ORGANIZATION_APPROVED']);
      expect(logs[0].correlationId).not.toBeNull();
      expect(logs[0].correlationId).toBe(logs[1].correlationId);
      expect(logs.find((l) => l.action === 'ORGANIZATION_APPROVED')?.reason).toBe('Registration reference checked');

      const me = await request(app.getHttpServer()).get(`${API}/auth/me`).set('Cookie', member.cookie).expect(200);
      expect(me.body.membership).toMatchObject({ organizationId: orgId, role: 'ORG_ADMIN' });
    });

    it('is 404 for an unknown id and 409 once already reviewed', async () => {
      const { orgId } = await pendingApplication();
      const actorId = await adminId();

      await expect(service().approve(actorId, '019a4b00-0000-7000-8000-00000000ffff', 'x')).rejects.toMatchObject({ status: 404 });
      await service().approve(actorId, orgId, 'ok');
      await expect(service().approve(actorId, orgId, 'again')).rejects.toMatchObject({ status: 409 });
      await expect(prisma.organizationMembership.count()).resolves.toBe(1);
    });

    // Checklist test 3: the applicant gained an active membership elsewhere after applying.
    it('refuses approval and rolls everything back when the applicant joined another organization', async () => {
      const { member, orgId } = await pendingApplication();
      const actorId = await adminId();
      const other = await prisma.organization.create({
        data: { applicantId: actorId, name: 'Other Org', type: 'NGO', verificationStatus: 'VERIFIED' },
      });
      await prisma.organizationMembership.create({ data: { organizationId: other.id, accountId: member.accountId, role: 'STAFF' } });

      await expect(service().approve(actorId, orgId, 'ok')).rejects.toMatchObject({ status: 409 });

      const organization = await prisma.organization.findUniqueOrThrow({ where: { id: orgId } });
      expect(organization).toMatchObject({ verificationStatus: 'PENDING', reviewReason: null, reviewedAt: null });
      await expect(prisma.activityLog.count({ where: { actorId } })).resolves.toBe(0);
    });
  });

  describe('reject (service)', () => {
    it('rejects with a reason, creates no membership, and lets the applicant apply again', async () => {
      const member = await signedInMember();
      const first = await apply(member).expect(201);
      const admin = await prisma.account.create({
        data: { email: 'reviewer@example.com', passwordHash: '$argon2id$x', displayName: 'Reviewer', platformRole: 'SYSTEM_ADMIN' },
      });

      await app.get(OrganizationService).reject(admin.id, first.body.id, 'Registration reference not found');

      const mine = await request(app.getHttpServer())
        .get(`${API}/organizations/applications/mine`)
        .set('Cookie', member.cookie)
        .expect(200);
      expect(mine.body).toMatchObject({ verificationStatus: 'REJECTED', reviewReason: 'Registration reference not found' });
      await expect(prisma.organizationMembership.count()).resolves.toBe(0);

      const log = await prisma.activityLog.findMany({ where: { actorId: admin.id } });
      expect(log).toMatchObject([{ action: 'ORGANIZATION_REJECTED', reason: 'Registration reference not found' }]);

      await expect(app.get(OrganizationService).reject(admin.id, first.body.id, 'again')).rejects.toMatchObject({ status: 409 });
      await apply(member, { ...application, name: 'Second Try' }).expect(201);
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
        expect(Object.keys(item).sort()).toEqual(['id', 'name', 'type']);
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
  });
});
