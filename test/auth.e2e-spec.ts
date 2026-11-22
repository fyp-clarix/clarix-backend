import type { INestApplication } from '@nestjs/common';
import { createDecipheriv } from 'node:crypto';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  SESSION_ABSOLUTE_TTL_MS,
  SESSION_IDLE_TTL_MS,
} from '../src/features/auth/session/session.constants.js';
import {
  API,
  ORIGIN,
  createTestApp,
  login,
  register,
  resetDatabase,
  testAccount,
} from './e2e/helpers.js';

const HOUR_MS = 60 * 60 * 1000;

describe('Auth (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;

  const me = (cookie: string) =>
    request(app.getHttpServer()).get(`${API}/auth/me`).set('Cookie', cookie);

  beforeAll(async () => {
    app = await createTestApp();
    prisma = app.get(PrismaService);
  });

  beforeEach(async () => {
    await resetDatabase(app);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    await app.close();
  });

  describe('registration', () => {
    it('registers, signs in, and reads the current account', async () => {
      const created = await register(app).expect(201);
      expect(created.body).not.toHaveProperty('encryptedPrivateKey');

      const { cookie } = await login(app);
      const current = await me(cookie).expect(200);

      expect(current.body.walletAddress).toBe(created.body.walletAddress);
    });

    it('creates the account, its wallet and one activity-log row together', async () => {
      const created = await register(app).expect(201);
      const accountId = created.body.id as string;

      await expect(prisma.account.count()).resolves.toBe(1);
      await expect(prisma.wallet.count({ where: { accountId } })).resolves.toBe(
        1,
      );
      await expect(
        prisma.activityLog.count({
          where: { action: 'ACCOUNT_REGISTERED', subjectId: accountId },
        }),
      ).resolves.toBe(1);
    });

    it.each([
      ['the same email', testAccount.email],
      ['a different case', 'Member@Example.COM'],
      ['surrounding whitespace', '  member@example.com  '],
    ])('rejects a duplicate email given in %s (409)', async (_label, email) => {
      await register(app).expect(201);

      await register(app, { email }).expect(409);

      await expect(prisma.account.count()).resolves.toBe(1);
      await expect(prisma.wallet.count()).resolves.toBe(1);
    });
  });

  describe('wallet', () => {
    it('keeps exactly one personal wallet per account', async () => {
      const created = await register(app).expect(201);
      const accountId = created.body.id as string;

      await expect(
        prisma.wallet.create({
          data: {
            accountId,
            address: `0x${'1'.repeat(40)}`,
            encryptedPrivateKey: Buffer.alloc(60),
            keyVersion: 1,
          },
        }),
      ).rejects.toMatchObject({ code: 'P2002' });

      await expect(prisma.wallet.count({ where: { accountId } })).resolves.toBe(
        1,
      );
    });

    it('never exposes the private key in API responses, logs or activity rows', async () => {
      const output: string[] = [];
      const capture = (chunk: unknown) => {
        output.push(String(chunk));
        return true;
      };
      vi.spyOn(process.stdout, 'write').mockImplementation(capture);
      vi.spyOn(process.stderr, 'write').mockImplementation(capture);
      for (const method of ['log', 'info', 'warn', 'error', 'debug'] as const) {
        vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
          output.push(args.map(String).join(' '));
        });
      }

      const responses: unknown[] = [];
      const created = await register(app).expect(201);
      responses.push(created.body);
      await register(app)
        .expect(409)
        .then((res) => responses.push(res.body));
      const { res: loginRes, cookie } = await login(app);
      responses.push(loginRes.body);
      responses.push((await me(cookie).expect(200)).body);

      const wallet = await prisma.wallet.findUniqueOrThrow({
        where: { accountId: created.body.id as string },
      });
      const stored = Buffer.from(wallet.encryptedPrivateKey);
      const privateKey = decryptPrivateKey(stored);
      expect(privateKey).toMatch(/^0x[0-9a-f]{64}$/);

      const activity = await prisma.activityLog.findMany();
      const haystack = [
        ...output,
        JSON.stringify(responses),
        JSON.stringify(activity),
      ]
        .join('\n')
        .toLowerCase();
      const secrets = [
        privateKey.slice(2),
        stored.toString('hex'),
        stored.toString('base64').toLowerCase(),
        stored.toString('base64url').toLowerCase(),
      ];

      for (const secret of secrets) {
        expect(haystack).not.toContain(secret);
      }
    });
  });

  describe('current account membership', () => {
    // S1 endpoints for applying and approving do not exist yet, so the organization is inserted directly.
    async function addMembership(accountId: string, status: 'ACTIVE' | 'INACTIVE') {
      const organization = await prisma.organization.create({
        data: { applicantId: accountId, name: 'Relief Org', type: 'NGO', verificationStatus: 'VERIFIED' },
      });
      await prisma.organizationMembership.create({
        data: {
          organizationId: organization.id,
          accountId,
          role: 'COORDINATOR',
          status,
          volunteerEnabled: true,
          ...(status === 'INACTIVE' && { endedAt: new Date() }),
        },
      });
      return organization;
    }

    it('is null for an account without an active membership', async () => {
      await register(app).expect(201);
      const { res, cookie } = await login(app);

      expect(res.body.membership).toBeNull();
      expect((await me(cookie).expect(200)).body.membership).toBeNull();
    });

    it('returns the active membership on sign-in and on /auth/me', async () => {
      const created = await register(app).expect(201);
      const organization = await addMembership(created.body.id as string, 'ACTIVE');

      const expected = {
        organizationId: organization.id,
        organizationName: 'Relief Org',
        organizationLogoUrl: null,
        role: 'COORDINATOR',
        volunteerEnabled: true,
      };
      const { res, cookie } = await login(app);

      expect(res.body.membership).toEqual(expected);
      expect((await me(cookie).expect(200)).body.membership).toEqual(expected);
    });

    it('ignores an inactive membership', async () => {
      const created = await register(app).expect(201);
      await addMembership(created.body.id as string, 'INACTIVE');
      const { cookie } = await login(app);

      expect((await me(cookie).expect(200)).body.membership).toBeNull();
    });
  });

  describe('sign-in', () => {
    it('rejects a wrong password and an unknown email with the same 401 and no session', async () => {
      await register(app).expect(201);

      const attempt = (email: string, password: string) =>
        request(app.getHttpServer())
          .post(`${API}/auth/login`)
          .set('Origin', ORIGIN)
          .send({ email, password });

      const wrongPassword = await attempt(
        testAccount.email,
        'not the right password',
      ).expect(401);
      const unknownEmail = await attempt(
        'nobody@example.com',
        testAccount.password,
      ).expect(401);

      expect(wrongPassword.body.message).toBe(unknownEmail.body.message);
      expect(wrongPassword.headers['set-cookie']).toBeUndefined();
      await expect(prisma.authSession.count()).resolves.toBe(0);
    });
  });

  describe('sessions', () => {
    it('rejects a cookie-authenticated write without a valid CSRF token', async () => {
      await register(app).expect(201);
      const { cookie, csrfToken } = await login(app);
      const logout = () =>
        request(app.getHttpServer())
          .post(`${API}/auth/logout`)
          .set('Cookie', cookie)
          .set('Origin', ORIGIN);

      await logout().expect(403);
      await logout().set('X-CSRF-Token', 'wrong').expect(403);
      await logout().set('X-CSRF-Token', csrfToken).expect(204);
      await me(cookie).expect(401);
    });

    it('expires a session left unused for the idle limit', async () => {
      // Only Date is faked, so the database driver and HTTP server keep real timers.
      vi.useFakeTimers({ toFake: ['Date'] });
      const start = Date.now();
      await register(app).expect(201);
      const { cookie } = await login(app);

      vi.setSystemTime(start + SESSION_IDLE_TTL_MS - 60_000);
      await me(cookie).expect(200);

      // That request extended the idle window, so measure from it.
      vi.setSystemTime(start + 2 * SESSION_IDLE_TTL_MS);
      await me(cookie).expect(401);
    });

    it('expires an actively used session at the absolute limit', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      const start = Date.now();
      await register(app).expect(201);
      const { cookie } = await login(app);

      // Use the session every 11 hours, always inside the 12-hour idle window.
      let elapsed = 0;
      while (elapsed + 11 * HOUR_MS < SESSION_ABSOLUTE_TTL_MS) {
        elapsed += 11 * HOUR_MS;
        vi.setSystemTime(start + elapsed);
        await me(cookie).expect(200);
      }

      vi.setSystemTime(start + SESSION_ABSOLUTE_TTL_MS + 1_000);
      await me(cookie).expect(401);
    });
  });
});

// Mirrors WalletService storage: nonce(12) || ciphertext || tag(16), AES-256-GCM under MASTER_KEY.
function decryptPrivateKey(stored: Buffer): string {
  const masterKey = Buffer.from(process.env.MASTER_KEY ?? '', 'base64');
  const decipher = createDecipheriv(
    'aes-256-gcm',
    masterKey,
    stored.subarray(0, 12),
  );
  decipher.setAuthTag(stored.subarray(stored.length - 16));
  return Buffer.concat([
    decipher.update(stored.subarray(12, stored.length - 16)),
    decipher.final(),
  ]).toString('utf8');
}
