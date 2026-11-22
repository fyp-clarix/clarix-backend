import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  API,
  ORIGIN,
  bootstrapAdmin,
  createTestApp,
  login,
  register,
  resetDatabase,
  testAdmin,
} from './e2e/helpers.js';

describe('Admin (e2e)', () => {
  let app: INestApplication<App>;

  beforeAll(async () => {
    app = await createTestApp();
  });

  beforeEach(async () => {
    await resetDatabase(app);
  });

  afterAll(async () => {
    await app.close();
  });

  const me = (cookie: string) => request(app.getHttpServer()).get(`${API}/auth/me`).set('Cookie', cookie);

  const suspend = (id: string, { cookie, csrfToken }: { cookie: string; csrfToken: string }) =>
    request(app.getHttpServer())
      .post(`${API}/admin/accounts/${id}/suspend`)
      .set('Cookie', cookie)
      .set('Origin', ORIGIN)
      .set('X-CSRF-Token', csrfToken);

  describe('first-admin bootstrap', () => {
    it('creates a SYSTEM_ADMIN with a wallet and logs the registration', async () => {
      const res = await bootstrapAdmin(app).expect(201);
      expect(res.body).not.toHaveProperty('encryptedPrivateKey');

      const admin = await login(app, testAdmin);
      const current = await me(admin.cookie).expect(200);
      expect(current.body.platformRole).toBe('SYSTEM_ADMIN');
      expect(current.body.walletAddress).toBe(res.body.walletAddress);

      const log = await app.get(PrismaService).activityLog.findMany({ where: { subjectId: res.body.id } });
      expect(log).toMatchObject([{ action: 'ACCOUNT_REGISTERED', safeAfter: { platformRole: 'SYSTEM_ADMIN' } }]);
    });

    it('rejects a wrong token', async () => {
      await bootstrapAdmin(app, { token: 'not-the-token' }).expect(403);
    });

    it('works once and is refused after an administrator exists', async () => {
      await bootstrapAdmin(app).expect(201);
      await bootstrapAdmin(app, { email: 'second@example.com' }).expect(409);
    });

    it('creates exactly one administrator under concurrent requests', async () => {
      const results = await Promise.all(
        ['a@example.com', 'b@example.com', 'c@example.com'].map((email) => bootstrapAdmin(app, { email })),
      );

      expect(results.map((r) => r.status).sort()).toEqual([201, 409, 409]);
      expect(await app.get(PrismaService).account.count({ where: { platformRole: 'SYSTEM_ADMIN' } })).toBe(1);
    });

    it('cannot be used to set platformRole through public registration', async () => {
      await request(app.getHttpServer())
        .post(`${API}/auth/register`)
        .set('Origin', ORIGIN)
        .send({ ...testAdmin, platformRole: 'SYSTEM_ADMIN' })
        .expect(400);
    });
  });

  describe('account suspension', () => {
    it('denies a MEMBER (403)', async () => {
      const target = await register(app, { email: 'target@example.com' }).expect(201);
      await register(app).expect(201);
      const member = await login(app);

      await suspend(target.body.id, member).expect(403);
    });

    it('suspends an ACTIVE account, revokes its sessions and blocks sign-in', async () => {
      await bootstrapAdmin(app).expect(201);
      const admin = await login(app, testAdmin);
      const target = await register(app).expect(201);
      const member = await login(app);

      await suspend(target.body.id, admin).expect(204);

      await me(member.cookie).expect(401);
      await request(app.getHttpServer())
        .post(`${API}/auth/login`)
        .set('Origin', ORIGIN)
        .send({ email: 'member@example.com', password: 'correct horse battery' })
        .expect(401);

      const prisma = app.get(PrismaService);
      expect(await prisma.authSession.count({ where: { accountId: target.body.id, revokedAt: null } })).toBe(0);
      expect(await prisma.activityLog.findMany({ where: { action: 'ACCOUNT_SUSPENDED' } })).toMatchObject([
        { subjectId: target.body.id, safeBefore: { status: 'ACTIVE' }, safeAfter: { status: 'SUSPENDED' } },
      ]);
    });

    it('refuses an account that is not ACTIVE (409)', async () => {
      await bootstrapAdmin(app).expect(201);
      const admin = await login(app, testAdmin);
      const target = await register(app).expect(201);

      await suspend(target.body.id, admin).expect(204);
      await suspend(target.body.id, admin).expect(409);
    });

    it('refuses self-suspension, unknown and malformed ids', async () => {
      const created = await bootstrapAdmin(app).expect(201);
      const admin = await login(app, testAdmin);

      await suspend(created.body.id, admin).expect(403);
      await suspend('01900000-0000-7000-8000-000000000000', admin).expect(404);
      await suspend('not-a-uuid', admin).expect(400);
    });

    it('requires the CSRF token', async () => {
      await bootstrapAdmin(app).expect(201);
      const admin = await login(app, testAdmin);
      const target = await register(app).expect(201);

      await suspend(target.body.id, { ...admin, csrfToken: 'wrong' }).expect(403);
    });
  });

  describe('account reactivation', () => {
    const reactivate = (id: string, { cookie, csrfToken }: { cookie: string; csrfToken: string }) =>
      request(app.getHttpServer())
        .post(`${API}/admin/accounts/${id}/reactivate`)
        .set('Cookie', cookie)
        .set('Origin', ORIGIN)
        .set('X-CSRF-Token', csrfToken);

    it('denies a MEMBER (403)', async () => {
      const target = await register(app, { email: 'target@example.com' }).expect(201);
      await register(app).expect(201);
      const member = await login(app);

      await reactivate(target.body.id, member).expect(403);
    });

    it('reactivates a SUSPENDED account, logs it and allows sign-in again', async () => {
      await bootstrapAdmin(app).expect(201);
      const admin = await login(app, testAdmin);
      const target = await register(app).expect(201);
      await suspend(target.body.id, admin).expect(204);

      await reactivate(target.body.id, admin).expect(204);

      const member = await login(app);
      await me(member.cookie).expect(200);
      expect(await app.get(PrismaService).activityLog.findMany({ where: { action: 'ACCOUNT_REACTIVATED' } })).toMatchObject([
        { subjectId: target.body.id, safeBefore: { status: 'SUSPENDED' }, safeAfter: { status: 'ACTIVE' } },
      ]);
    });

    it('refuses an account that is not SUSPENDED (409), unknown and malformed ids', async () => {
      await bootstrapAdmin(app).expect(201);
      const admin = await login(app, testAdmin);
      const target = await register(app).expect(201);

      await reactivate(target.body.id, admin).expect(409);
      await reactivate('01900000-0000-7000-8000-000000000000', admin).expect(404);
      await reactivate('not-a-uuid', admin).expect(400);
    });

    it('requires the CSRF token', async () => {
      await bootstrapAdmin(app).expect(201);
      const admin = await login(app, testAdmin);
      const target = await register(app).expect(201);
      await suspend(target.body.id, admin).expect(204);

      await reactivate(target.body.id, { ...admin, csrfToken: 'wrong' }).expect(403);
    });
  });

  describe('account counts', () => {
    const counts = (cookie: string) => request(app.getHttpServer()).get(`${API}/admin/accounts/counts`).set('Cookie', cookie);

    it('denies a MEMBER (403)', async () => {
      await register(app).expect(201);
      const member = await login(app);

      await counts(member.cookie).expect(403);
    });

    it('counts accounts by status', async () => {
      await bootstrapAdmin(app).expect(201);
      const admin = await login(app, testAdmin);
      const target = await register(app, { email: 'target@example.com' }).expect(201);
      await register(app).expect(201);
      await suspend(target.body.id, admin).expect(204);

      const res = await counts(admin.cookie).expect(200);
      expect(res.body).toEqual({ total: 3, active: 2, suspended: 1, closed: 0 });
    });
  });

  describe('account listing', () => {
    const list = (cookie: string, query = '') =>
      request(app.getHttpServer()).get(`${API}/admin/accounts${query}`).set('Cookie', cookie);

    it('denies a MEMBER (403)', async () => {
      await register(app).expect(201);
      const member = await login(app);

      await list(member.cookie).expect(403);
    });

    it('lists accounts newest first, without private fields', async () => {
      await bootstrapAdmin(app).expect(201);
      const admin = await login(app, testAdmin);
      await register(app, { email: 'first@example.com', displayName: 'First', phone: '+60123456789' }).expect(201);
      await register(app, { email: 'second@example.com', displayName: 'Second' }).expect(201);

      const res = await list(admin.cookie).expect(200);

      expect(res.body).toMatchObject({ total: 3, limit: 20, offset: 0 });
      expect(res.body.items.map((a: { email: string }) => a.email)).toEqual([
        'second@example.com',
        'first@example.com',
        'admin@example.com',
      ]);
      for (const item of res.body.items) {
        expect(Object.keys(item).sort()).toEqual(['avatarUrl', 'createdAt', 'displayName', 'email', 'id', 'platformRole', 'status']);
      }
    });

    it('filters by status and search, and pages', async () => {
      await bootstrapAdmin(app).expect(201);
      const admin = await login(app, testAdmin);
      const target = await register(app, { email: 'aisyah@example.com', displayName: 'Aisyah' }).expect(201);
      await register(app, { email: 'other@example.com', displayName: 'Other' }).expect(201);
      await suspend(target.body.id, admin).expect(204);

      const suspended = await list(admin.cookie, '?status=SUSPENDED').expect(200);
      expect(suspended.body.items.map((a: { id: string }) => a.id)).toEqual([target.body.id]);

      const searched = await list(admin.cookie, '?search=AISY').expect(200);
      expect(searched.body.total).toBe(1);

      const paged = await list(admin.cookie, '?limit=1&offset=1').expect(200);
      expect(paged.body).toMatchObject({ total: 3, limit: 1, offset: 1 });
      expect(paged.body.items).toHaveLength(1);
    });

    it('rejects invalid query parameters (400)', async () => {
      await bootstrapAdmin(app).expect(201);
      const admin = await login(app, testAdmin);

      await list(admin.cookie, '?limit=0').expect(400);
      await list(admin.cookie, '?limit=101').expect(400);
      await list(admin.cookie, '?status=BANNED').expect(400);
      await list(admin.cookie, '?unknown=1').expect(400);
    });
  });
});
