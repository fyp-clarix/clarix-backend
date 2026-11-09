import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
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
});
