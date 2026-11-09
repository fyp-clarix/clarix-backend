import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import type { MembershipRole } from '../src/generated/prisma/enums.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { API, ORIGIN, createTestApp, login, register, resetDatabase, seeded } from './e2e/helpers.js';

type Session = { cookie: string; csrfToken: string };
type Person = Session & { accountId: string };

describe('Organization inventory (e2e)', () => {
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

  async function person(name: string): Promise<Person> {
    const email = `${name}@example.com`;
    const created = await register(app, { email, displayName: name }).expect(201);
    return { accountId: created.body.id as string, ...(await login(app, { email })) };
  }

  // Set up directly: application, approval and members are covered by their own specs.
  async function organizationWith(who: Person, role: MembershipRole, name = 'Relief Org') {
    const org = await prisma.organization.create({
      data: { applicantId: who.accountId, name, type: 'NGO', verificationStatus: 'VERIFIED' },
    });
    await prisma.organizationMembership.create({ data: { organizationId: org.id, accountId: who.accountId, role } });
    return org;
  }

  const list = (orgId: string, { cookie }: Session) =>
    request(app.getHttpServer()).get(`${API}/organizations/${orgId}/inventory`).set('Cookie', cookie);

  const create = (orgId: string, { cookie, csrfToken }: Session, body: object) =>
    request(app.getHttpServer())
      .post(`${API}/organizations/${orgId}/inventory`)
      .set('Cookie', cookie)
      .set('Origin', ORIGIN)
      .set('X-CSRF-Token', csrfToken)
      .send(body);

  const foodAtBukitJalil = { categoryId: seeded.food, locationId: seeded.bukitJalil, unit: 'kg', availableQuantity: '120.5' };

  describe('list', () => {
    it('lets any active member, STAFF included, read the stock with exact quantities', async () => {
      const staff = await person('staff');
      const org = await organizationWith(staff, 'STAFF');
      await prisma.organizationInventory.createMany({
        data: [
          { organizationId: org.id, categoryId: seeded.food, locationId: seeded.darulMakmur, unit: 'kg', availableQuantity: '120.5' },
          { organizationId: org.id, categoryId: seeded.water, locationId: seeded.bukitJalil, unit: 'bottle', availableQuantity: '1200' },
        ],
      });

      const res = await list(org.id, staff).expect(200);

      expect(res.headers['cache-control']).toBe('no-store');
      expect(res.body.total).toBe(2);
      expect(res.body.items).toMatchObject([
        { category: { code: 'WATER' }, location: { name: 'Bukit Jalil National Stadium' }, unit: 'bottle', availableQuantity: '1200' },
        { category: { code: 'FOOD' }, location: { name: 'Darul Makmur Stadium' }, unit: 'kg', availableQuantity: '120.5' },
      ]);
      expect(typeof res.body.items[0].updatedAt).toBe('string');
    });

    it("shows only the route organization's stock, and denies non-members with 403", async () => {
      const mine = await person('mine');
      const theirs = await person('theirs');
      const myOrg = await organizationWith(mine, 'ORG_ADMIN');
      const theirOrg = await organizationWith(theirs, 'ORG_ADMIN', 'Their Org');
      await prisma.organizationInventory.create({
        data: { organizationId: theirOrg.id, categoryId: seeded.food, locationId: seeded.bukitJalil, unit: 'kg', availableQuantity: '5' },
      });

      await expect(list(myOrg.id, mine).expect(200)).resolves.toMatchObject({ body: { total: 0, items: [] } });
      await list(theirOrg.id, mine).expect(403);
    });
  });

  describe('create', () => {
    it('lets a COORDINATOR add a row, returns it and logs INVENTORY_CREATED', async () => {
      const coordinator = await person('coordinator');
      const org = await organizationWith(coordinator, 'COORDINATOR');

      const res = await create(org.id, coordinator, foodAtBukitJalil).expect(201);

      expect(res.body).toMatchObject({
        category: { id: seeded.food, code: 'FOOD' },
        location: { id: seeded.bukitJalil },
        unit: 'kg',
        availableQuantity: '120.5',
      });
      await expect(prisma.activityLog.findMany({ where: { subjectId: res.body.id } })).resolves.toMatchObject([
        {
          action: 'INVENTORY_CREATED',
          actorId: coordinator.accountId,
          safeAfter: { organizationId: org.id, categoryId: seeded.food, locationId: seeded.bukitJalil, unit: 'kg', availableQuantity: '120.5' },
        },
      ]);
    });

    // Checklist test 7.
    it('denies STAFF creating inventory with 403', async () => {
      const staff = await person('staff');
      const org = await organizationWith(staff, 'STAFF');

      await create(org.id, staff, foodAtBukitJalil).expect(403);
      await expect(prisma.organizationInventory.count()).resolves.toBe(0);
    });

    it('rejects an unknown, inactive or FUNDS category, a unit the category does not allow, and an unknown location with 400', async () => {
      const admin = await person('admin');
      const org = await organizationWith(admin, 'ORG_ADMIN');
      const funds = await prisma.resourceCategory.create({
        data: { code: 'MONEY', name: 'Money', supportedType: 'FUNDS', allowedUnits: ['TRNSK'] },
      });
      const retired = await prisma.resourceCategory.create({
        data: { code: 'RETIRED', name: 'Retired', supportedType: 'GOODS', allowedUnits: ['box'], active: false },
      });
      const unknown = '019a4b00-0000-7000-8000-00000000ffff';

      const cases: [object, string][] = [
        [{ ...foodAtBukitJalil, categoryId: unknown }, 'Unknown category'],
        [{ ...foodAtBukitJalil, categoryId: retired.id, unit: 'box' }, 'Unknown category'],
        [{ ...foodAtBukitJalil, categoryId: funds.id, unit: 'TRNSK' }, 'Funds are not inventory stock'],
        [{ ...foodAtBukitJalil, unit: 'litre' }, 'Unit must be one of: kg, pack'],
        [{ ...foodAtBukitJalil, locationId: unknown }, 'Unknown location'],
      ];
      for (const [body, message] of cases) {
        const res = await create(org.id, admin, body).expect(400);
        expect(res.body.message).toBe(message);
      }

      await create(org.id, admin, { ...foodAtBukitJalil, availableQuantity: '-1' }).expect(400);
      await create(org.id, admin, { ...foodAtBukitJalil, availableQuantity: '1.2345' }).expect(400);
      await expect(prisma.organizationInventory.count()).resolves.toBe(0);
    });

    it('refuses a second row for the same category, unit and location with 409', async () => {
      const admin = await person('admin');
      const org = await organizationWith(admin, 'ORG_ADMIN');

      await create(org.id, admin, foodAtBukitJalil).expect(201);
      await create(org.id, admin, { ...foodAtBukitJalil, availableQuantity: '5' }).expect(409);
      await create(org.id, admin, { ...foodAtBukitJalil, unit: 'pack' }).expect(201);
    });
  });
});
