import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import type { MembershipRole, VerificationStatus } from '../src/generated/prisma/enums.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { API, ORIGIN, createTestApp, login, register, resetDatabase } from './e2e/helpers.js';

type Session = { cookie: string; csrfToken: string };
type Person = Session & { accountId: string; email: string };

describe('Organization members (e2e)', () => {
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

  // A registered, signed-in account.
  async function person(name: string): Promise<Person> {
    const email = `${name}@example.com`;
    const created = await register(app, { email, displayName: name }).expect(201);
    return { accountId: created.body.id as string, email, ...(await login(app, { email })) };
  }

  // Set up directly: application and approval are covered by organization.e2e-spec.ts.
  // Needs at least one registered account to act as applicant.
  async function organization(status: VerificationStatus = 'VERIFIED', name = 'Relief Org') {
    const applicant = await prisma.account.findFirstOrThrow();
    return prisma.organization.create({ data: { applicantId: applicant.id, name, type: 'NGO', verificationStatus: status } });
  }

  async function join(orgId: string, who: Person, role: MembershipRole, status: 'ACTIVE' | 'INACTIVE' = 'ACTIVE') {
    return prisma.organizationMembership.create({
      data: { organizationId: orgId, accountId: who.accountId, role, status, ...(status === 'INACTIVE' && { endedAt: new Date() }) },
    });
  }

  const list = (orgId: string, { cookie }: Session, query = '') =>
    request(app.getHttpServer()).get(`${API}/organizations/${orgId}/members${query}`).set('Cookie', cookie);

  const add = (orgId: string, { cookie, csrfToken }: Session, body: object) =>
    request(app.getHttpServer())
      .post(`${API}/organizations/${orgId}/members`)
      .set('Cookie', cookie)
      .set('Origin', ORIGIN)
      .set('X-CSRF-Token', csrfToken)
      .send(body);

  const update = (orgId: string, membershipId: string, { cookie, csrfToken }: Session, body: object) =>
    request(app.getHttpServer())
      .patch(`${API}/organizations/${orgId}/members/${membershipId}`)
      .set('Cookie', cookie)
      .set('Origin', ORIGIN)
      .set('X-CSRF-Token', csrfToken)
      .send(body);

  const deactivate = (orgId: string, membershipId: string, { cookie, csrfToken }: Session) =>
    request(app.getHttpServer())
      .post(`${API}/organizations/${orgId}/members/${membershipId}/deactivate`)
      .set('Cookie', cookie)
      .set('Origin', ORIGIN)
      .set('X-CSRF-Token', csrfToken);

  const logsFor = (subjectId: string) =>
    prisma.activityLog.findMany({ where: { subjectId }, orderBy: { occurredAt: 'asc' } });

  describe('organization access (OrgRolesGuard)', () => {
    it('lets any active member list ACTIVE members, without phone numbers', async () => {
      const admin = await person('admin');
      const staff = await person('staff');
      const former = await person('former');
      const org = await organization();
      await join(org.id, admin, 'ORG_ADMIN');
      await join(org.id, staff, 'STAFF');
      await join(org.id, former, 'STAFF', 'INACTIVE');

      const res = await list(org.id, staff).expect(200);

      expect(res.headers['cache-control']).toBe('no-store');
      expect(res.body.total).toBe(2);
      expect(res.body.items.map((m: { email: string }) => m.email).sort()).toEqual(['admin@example.com', 'staff@example.com']);
      expect(res.body.items[0]).not.toHaveProperty('phone');

      const formerOnly = await list(org.id, staff, '?status=INACTIVE').expect(200);
      expect(formerOnly.body.items).toMatchObject([{ email: 'former@example.com', status: 'INACTIVE' }]);
    });

    it('denies a signed-in account that is not a member with 403', async () => {
      const outsider = await person('outsider');
      const org = await organization();

      await list(org.id, outsider).expect(403);
    });

    // Checklist test 4.
    it('denies an INACTIVE member every organization action with 403', async () => {
      const former = await person('former');
      const newcomer = await person('newcomer');
      const org = await organization();
      await join(org.id, former, 'ORG_ADMIN', 'INACTIVE');

      await list(org.id, former).expect(403);
      await add(org.id, former, { email: newcomer.email, role: 'STAFF' }).expect(403);
    });

    it('denies members of an organization that is not VERIFIED with 403', async () => {
      const admin = await person('admin');
      const org = await organization('SUSPENDED');
      await join(org.id, admin, 'ORG_ADMIN');

      await list(org.id, admin).expect(403);
    });

    it('is 404 for an unknown or malformed organization id', async () => {
      const someone = await person('someone');

      await list('019a4b00-0000-7000-8000-00000000ffff', someone).expect(404);
      await list('not-a-uuid', someone).expect(404);
    });

    it('requires a session', async () => {
      await person('applicant');
      const org = await organization();
      await request(app.getHttpServer()).get(`${API}/organizations/${org.id}/members`).expect(401);
    });
  });

  describe('add member', () => {
    it('lets an ORG_ADMIN add an existing account, returns it and logs MEMBERSHIP_ADDED', async () => {
      const admin = await person('admin');
      const newcomer = await person('newcomer');
      const org = await organization();
      await join(org.id, admin, 'ORG_ADMIN');

      const res = await add(org.id, admin, { email: '  NEWCOMER@example.com ', role: 'COORDINATOR' }).expect(201);

      expect(res.body).toMatchObject({
        accountId: newcomer.accountId,
        displayName: 'newcomer',
        email: 'newcomer@example.com',
        role: 'COORDINATOR',
        status: 'ACTIVE',
        volunteerEnabled: false,
        endedAt: null,
      });

      const log = await prisma.activityLog.findMany({ where: { subjectId: res.body.id } });
      expect(log).toMatchObject([
        {
          action: 'MEMBERSHIP_ADDED',
          actorId: admin.accountId,
          safeAfter: { organizationId: org.id, accountId: newcomer.accountId, role: 'COORDINATOR', status: 'ACTIVE' },
        },
      ]);
      expect(JSON.stringify(log)).not.toContain('newcomer@example.com');

      const me = await request(app.getHttpServer()).get(`${API}/auth/me`).set('Cookie', newcomer.cookie).expect(200);
      expect(me.body.membership).toMatchObject({ organizationId: org.id, role: 'COORDINATOR' });
    });

    // Checklist test 5 (adding with a role is assigning a role).
    it('denies adding to every role except ORG_ADMIN with 403', async () => {
      const newcomer = await person('newcomer');
      const org = await organization();

      for (const role of ['LEAD_COORDINATOR', 'COORDINATOR', 'STAFF'] as const) {
        const member = await person(role.toLowerCase());
        await join(org.id, member, role);
        await add(org.id, member, { email: newcomer.email, role: 'ORG_ADMIN' }).expect(403);
      }
      await expect(prisma.organizationMembership.count({ where: { accountId: newcomer.accountId } })).resolves.toBe(0);
    });

    it('refuses an unknown email, a suspended account and a member of another organization with the same 409', async () => {
      const admin = await person('admin');
      const suspended = await person('suspended');
      const elsewhere = await person('elsewhere');
      const org = await organization();
      const other = await organization('VERIFIED', 'Other Org');
      await join(org.id, admin, 'ORG_ADMIN');
      await join(other.id, elsewhere, 'STAFF');
      await prisma.account.update({ where: { id: suspended.accountId }, data: { status: 'SUSPENDED' } });

      const refusals = await Promise.all(
        ['nobody@example.com', suspended.email, elsewhere.email].map((email) =>
          add(org.id, admin, { email, role: 'STAFF' }).expect(409),
        ),
      );

      const messages = refusals.map((res) => res.body.message);
      expect(new Set(messages).size).toBe(1);
      await expect(prisma.organizationMembership.count({ where: { organizationId: org.id } })).resolves.toBe(1);
    });

    it('rejects an invalid body with 400', async () => {
      const admin = await person('admin');
      const org = await organization();
      await join(org.id, admin, 'ORG_ADMIN');

      await add(org.id, admin, { email: 'not-an-email', role: 'STAFF' }).expect(400);
      await add(org.id, admin, { email: 'x@example.com', role: 'OWNER' }).expect(400);
    });
  });
  describe('update member', () => {
    it('changes the role and the volunteer flag, logging each change with one correlation id', async () => {
      const admin = await person('admin');
      const staff = await person('staff');
      const org = await organization();
      await join(org.id, admin, 'ORG_ADMIN');
      const membership = await join(org.id, staff, 'STAFF');

      const res = await update(org.id, membership.id, admin, { role: 'COORDINATOR', volunteerEnabled: true }).expect(200);
      expect(res.body).toMatchObject({ id: membership.id, role: 'COORDINATOR', volunteerEnabled: true });

      const logs = await logsFor(membership.id);
      expect(logs.map((l) => l.action).sort()).toEqual(['MEMBERSHIP_ROLE_CHANGED', 'MEMBERSHIP_VOLUNTEER_CHANGED']);
      expect(logs[0].correlationId).not.toBeNull();
      expect(logs[0].correlationId).toBe(logs[1].correlationId);
      expect(logs.find((l) => l.action === 'MEMBERSHIP_ROLE_CHANGED')).toMatchObject({
        actorId: admin.accountId,
        safeBefore: { role: 'STAFF' },
        safeAfter: { role: 'COORDINATOR' },
      });
    });

    it('returns the member unchanged and logs nothing when nothing changes', async () => {
      const admin = await person('admin');
      const org = await organization();
      const membership = await join(org.id, admin, 'ORG_ADMIN');

      await update(org.id, membership.id, admin, { role: 'ORG_ADMIN', volunteerEnabled: false }).expect(200);
      await expect(logsFor(membership.id)).resolves.toEqual([]);
      await update(org.id, membership.id, admin, {}).expect(400);
    });

    // Checklist test 5.
    it('denies a non-ORG_ADMIN changing roles or volunteer capability with 403', async () => {
      const coordinator = await person('coordinator');
      const staff = await person('staff');
      const org = await organization();
      await join(org.id, coordinator, 'COORDINATOR');
      const membership = await join(org.id, staff, 'STAFF');

      await update(org.id, membership.id, coordinator, { role: 'ORG_ADMIN' }).expect(403);
      await update(org.id, membership.id, coordinator, { volunteerEnabled: true }).expect(403);
      await expect(prisma.organizationMembership.findUniqueOrThrow({ where: { id: membership.id } })).resolves.toMatchObject({
        role: 'STAFF',
        volunteerEnabled: false,
      });
    });

    // Checklist test 6.
    it('refuses to demote the last active ORG_ADMIN, but allows it while another remains', async () => {
      const admin = await person('admin');
      const second = await person('second');
      const org = await organization();
      const adminMembership = await join(org.id, admin, 'ORG_ADMIN');

      await update(org.id, adminMembership.id, admin, { role: 'STAFF' }).expect(409);

      await join(org.id, second, 'ORG_ADMIN');
      await update(org.id, adminMembership.id, admin, { role: 'STAFF' }).expect(200);
    });

    it('lets exactly one of two concurrent mutual demotions succeed', async () => {
      const first = await person('first');
      const second = await person('second');
      const org = await organization();
      const a = await join(org.id, first, 'ORG_ADMIN');
      const b = await join(org.id, second, 'ORG_ADMIN');

      const results = await Promise.all([
        update(org.id, b.id, first, { role: 'STAFF' }),
        update(org.id, a.id, second, { role: 'STAFF' }),
      ]);

      expect(results.map((r) => r.status).sort((x, y) => x - y)).toEqual([200, 409]);
      await expect(
        prisma.organizationMembership.count({ where: { organizationId: org.id, role: 'ORG_ADMIN', status: 'ACTIVE' } }),
      ).resolves.toBe(1);
    });

    it('is 404 for a membership of another organization, and 409 for an INACTIVE one', async () => {
      const admin = await person('admin');
      const outsider = await person('outsider');
      const former = await person('former');
      const org = await organization();
      const other = await organization('VERIFIED', 'Other Org');
      await join(org.id, admin, 'ORG_ADMIN');
      const foreign = await join(other.id, outsider, 'STAFF');
      const inactive = await join(org.id, former, 'STAFF', 'INACTIVE');

      await update(org.id, foreign.id, admin, { role: 'COORDINATOR' }).expect(404);
      await update(org.id, inactive.id, admin, { role: 'COORDINATOR' }).expect(409);
      await expect(prisma.organizationMembership.findUniqueOrThrow({ where: { id: foreign.id } })).resolves.toMatchObject({ role: 'STAFF' });
    });
  });

  describe('deactivate member', () => {
    it('deactivates a member, keeps the row as history, logs it and ends their organization access', async () => {
      const admin = await person('admin');
      const staff = await person('staff');
      const org = await organization();
      await join(org.id, admin, 'ORG_ADMIN');
      const membership = await join(org.id, staff, 'STAFF');

      await deactivate(org.id, membership.id, admin).expect(204);

      const row = await prisma.organizationMembership.findUniqueOrThrow({ where: { id: membership.id } });
      expect(row.status).toBe('INACTIVE');
      expect(row.endedAt).toBeInstanceOf(Date);
      await expect(logsFor(membership.id)).resolves.toMatchObject([
        { action: 'MEMBERSHIP_DEACTIVATED', actorId: admin.accountId, safeBefore: { status: 'ACTIVE' }, safeAfter: { status: 'INACTIVE' } },
      ]);

      await list(org.id, staff).expect(403);
      const me = await request(app.getHttpServer()).get(`${API}/auth/me`).set('Cookie', staff.cookie).expect(200);
      expect(me.body.membership).toBeNull();

      await deactivate(org.id, membership.id, admin).expect(409);
    });

    // Checklist test 6.
    it('refuses to deactivate the last active ORG_ADMIN, including themselves', async () => {
      const admin = await person('admin');
      const second = await person('second');
      const org = await organization();
      const adminMembership = await join(org.id, admin, 'ORG_ADMIN');

      await deactivate(org.id, adminMembership.id, admin).expect(409);

      await join(org.id, second, 'ORG_ADMIN');
      await deactivate(org.id, adminMembership.id, admin).expect(204);
    });

    it('denies a non-ORG_ADMIN with 403', async () => {
      const coordinator = await person('coordinator');
      const staff = await person('staff');
      const org = await organization();
      await join(org.id, coordinator, 'COORDINATOR');
      const membership = await join(org.id, staff, 'STAFF');

      await deactivate(org.id, membership.id, coordinator).expect(403);
    });
  });
});
