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

  const list = (orgId: string, { cookie }: Session, query = '') =>
    request(app.getHttpServer()).get(`${API}/organizations/${orgId}/inventory${query}`).set('Cookie', cookie);

  const create = (orgId: string, { cookie, csrfToken }: Session, body: object) =>
    request(app.getHttpServer())
      .post(`${API}/organizations/${orgId}/inventory`)
      .set('Cookie', cookie)
      .set('Origin', ORIGIN)
      .set('X-CSRF-Token', csrfToken)
      .send(body);

  const update = (orgId: string, inventoryId: string, { cookie, csrfToken }: Session, body: object) =>
    request(app.getHttpServer())
      .patch(`${API}/organizations/${orgId}/inventory/${inventoryId}`)
      .set('Cookie', cookie)
      .set('Origin', ORIGIN)
      .set('X-CSRF-Token', csrfToken)
      .send(body);

  const updateLogs = (inventoryId: string) =>
    prisma.activityLog.findMany({ where: { subjectId: inventoryId, action: 'INVENTORY_UPDATED' }, orderBy: { occurredAt: 'asc' } });

  const foodAtBukitJalil = { categoryId: seeded.food, locationId: seeded.bukitJalil, name: 'Rice', unit: 'kg', availableQuantity: '120.5' };

  describe('list', () => {
    it('lets any active member, STAFF included, read the stock with exact quantities', async () => {
      const staff = await person('staff');
      const org = await organizationWith(staff, 'STAFF');
      await prisma.organizationInventory.createMany({
        data: [
          { organizationId: org.id, categoryId: seeded.food, locationId: seeded.darulMakmur, name: 'Rice', unit: 'kg', availableQuantity: '120.5', lowStockThreshold: '50.000' },
          { organizationId: org.id, categoryId: seeded.water, locationId: seeded.bukitJalil, name: 'Bottled water', unit: 'bottle', availableQuantity: '1200' },
        ],
      });

      const res = await list(org.id, staff).expect(200);

      expect(res.headers['cache-control']).toBe('no-store');
      expect(res.body.items).toMatchObject([
        { name: 'Bottled water', category: { code: 'WATER' }, location: { name: 'Bukit Jalil National Stadium' }, unit: 'bottle', availableQuantity: '1200', lowStockThreshold: null },
        { name: 'Rice', category: { code: 'FOOD' }, location: { name: 'Darul Makmur Stadium' }, unit: 'kg', availableQuantity: '120.5', lowStockThreshold: '50' },
      ]);
      expect(typeof res.body.items[0].updatedAt).toBe('string');
    });

    it("shows only the route organization's stock, and denies non-members with 403", async () => {
      const mine = await person('mine');
      const theirs = await person('theirs');
      const myOrg = await organizationWith(mine, 'ORG_ADMIN');
      const theirOrg = await organizationWith(theirs, 'ORG_ADMIN', 'Their Org');
      await prisma.organizationInventory.create({
        data: { organizationId: theirOrg.id, categoryId: seeded.food, locationId: seeded.bukitJalil, name: 'Rice', unit: 'kg', availableQuantity: '5' },
      });

      await expect(list(myOrg.id, mine).expect(200)).resolves.toMatchObject({ body: { items: [] } });
      await list(theirOrg.id, mine).expect(403);
    });

    it('returns every row unpaged, filters by ?categoryId=, and rejects paging parameters with 400', async () => {
      const admin = await person('admin');
      const org = await organizationWith(admin, 'ORG_ADMIN');
      await prisma.organizationInventory.createMany({
        data: Array.from({ length: 120 }, (_, i) => ({
          organizationId: org.id,
          categoryId: i < 100 ? seeded.food : seeded.water,
          locationId: seeded.bukitJalil,
          name: `Item ${i}`,
          unit: i < 100 ? 'kg' : 'litre',
          availableQuantity: '1',
        })),
      });

      expect((await list(org.id, admin).expect(200)).body.items).toHaveLength(120);
      const water = await list(org.id, admin, `?categoryId=${seeded.water}`).expect(200);
      expect(water.body.items).toHaveLength(20);
      expect(water.body.items.every((item: { category: { code: string } }) => item.category.code === 'WATER')).toBe(true);

      await list(org.id, admin, '?limit=10').expect(400);
      await list(org.id, admin, '?categoryId=not-a-uuid').expect(400);
    });
  });

  describe('create', () => {
    it('lets a COORDINATOR add a row, returns it and logs INVENTORY_CREATED', async () => {
      const coordinator = await person('coordinator');
      const org = await organizationWith(coordinator, 'COORDINATOR');

      const res = await create(org.id, coordinator, foodAtBukitJalil).expect(201);

      expect(res.body).toMatchObject({
        name: 'Rice',
        category: { id: seeded.food, code: 'FOOD' },
        location: { id: seeded.bukitJalil },
        unit: 'kg',
        availableQuantity: '120.5',
        lowStockThreshold: null,
      });
      await expect(prisma.activityLog.findMany({ where: { subjectId: res.body.id } })).resolves.toMatchObject([
        {
          action: 'INVENTORY_CREATED',
          actorId: coordinator.accountId,
          safeAfter: { organizationId: org.id, categoryId: seeded.food, locationId: seeded.bukitJalil, name: 'Rice', unit: 'kg', availableQuantity: '120.5', lowStockThreshold: null },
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
      await create(org.id, admin, { ...foodAtBukitJalil, name: undefined }).expect(400);
      await create(org.id, admin, { ...foodAtBukitJalil, name: '   ' }).expect(400);
      await create(org.id, admin, { ...foodAtBukitJalil, name: 'x'.repeat(101) }).expect(400);
      await expect(prisma.organizationInventory.count()).resolves.toBe(0);
    });

    it('refuses a second row for the same item, category, unit and location with 409, ignoring case and outer spaces', async () => {
      const admin = await person('admin');
      const org = await organizationWith(admin, 'ORG_ADMIN');

      await create(org.id, admin, foodAtBukitJalil).expect(201);
      await create(org.id, admin, { ...foodAtBukitJalil, availableQuantity: '5' }).expect(409);
      await create(org.id, admin, { ...foodAtBukitJalil, name: '  rICE ' }).expect(409);
      await create(org.id, admin, { ...foodAtBukitJalil, unit: 'pack' }).expect(201);
    });

    it('stores an alert level above 0 and logs it, and rejects 0 or a negative one with 400', async () => {
      const admin = await person('admin');
      const org = await organizationWith(admin, 'ORG_ADMIN');

      const res = await create(org.id, admin, { ...foodAtBukitJalil, lowStockThreshold: '40.50' }).expect(201);

      expect(res.body.lowStockThreshold).toBe('40.5');
      await expect(prisma.activityLog.findFirst({ where: { subjectId: res.body.id } })).resolves.toMatchObject({
        safeAfter: { lowStockThreshold: '40.5' },
      });
      await create(org.id, admin, { ...foodAtBukitJalil, name: 'Flour', lowStockThreshold: '0.000' }).expect(400);
      await create(org.id, admin, { ...foodAtBukitJalil, name: 'Flour', lowStockThreshold: '-1' }).expect(400);
      await expect(prisma.organizationInventory.count()).resolves.toBe(1);
    });

    it('keeps different items in the same category, unit and location as separate rows', async () => {
      const admin = await person('admin');
      const org = await organizationWith(admin, 'ORG_ADMIN');

      await create(org.id, admin, foodAtBukitJalil).expect(201);
      await create(org.id, admin, { ...foodAtBukitJalil, name: 'Flour', availableQuantity: '50' }).expect(201);

      const res = await list(org.id, admin).expect(200);
      expect(res.body.items.map((item: { name: string }) => item.name)).toEqual(['Flour', 'Rice']);
    });
  });

  describe('update', () => {
    async function rowFor(who: Person, role: MembershipRole) {
      const org = await organizationWith(who, role);
      const row = await prisma.organizationInventory.create({
        data: { organizationId: org.id, categoryId: seeded.food, locationId: seeded.bukitJalil, name: 'Rice', unit: 'kg', availableQuantity: '120.5' },
      });
      return { org, row };
    }

    it('changes the quantity, returns the row and logs before and after', async () => {
      const lead = await person('lead');
      const { org, row } = await rowFor(lead, 'LEAD_COORDINATOR');

      const res = await update(org.id, row.id, lead, { availableQuantity: '200.250' }).expect(200);

      expect(res.body).toMatchObject({ id: row.id, unit: 'kg', availableQuantity: '200.25' });
      await expect(updateLogs(row.id)).resolves.toMatchObject([
        { actorId: lead.accountId, safeBefore: { availableQuantity: '120.5' }, safeAfter: { availableQuantity: '200.25' } },
      ]);
    });

    it('returns the row unchanged and logs nothing for the same quantity written differently', async () => {
      const admin = await person('admin');
      const { org, row } = await rowFor(admin, 'ORG_ADMIN');

      await update(org.id, row.id, admin, { availableQuantity: '120.500' }).expect(200);
      await expect(updateLogs(row.id)).resolves.toEqual([]);
    });

    it('sets, changes and clears the alert level without touching the quantity, logging only what changed', async () => {
      const coordinator = await person('coordinator');
      const { org, row } = await rowFor(coordinator, 'COORDINATOR');

      const set = await update(org.id, row.id, coordinator, { lowStockThreshold: '50' }).expect(200);
      expect(set.body).toMatchObject({ availableQuantity: '120.5', lowStockThreshold: '50' });

      await update(org.id, row.id, coordinator, { lowStockThreshold: '50.000' }).expect(200);
      await update(org.id, row.id, coordinator, { availableQuantity: '100', lowStockThreshold: '60' }).expect(200);
      const cleared = await update(org.id, row.id, coordinator, { lowStockThreshold: null }).expect(200);
      expect(cleared.body).toMatchObject({ availableQuantity: '100', lowStockThreshold: null });

      await expect(updateLogs(row.id)).resolves.toMatchObject([
        { safeBefore: { lowStockThreshold: null }, safeAfter: { lowStockThreshold: '50' } },
        { safeBefore: { availableQuantity: '120.5', lowStockThreshold: '50' }, safeAfter: { availableQuantity: '100', lowStockThreshold: '60' } },
        { safeBefore: { lowStockThreshold: '60' }, safeAfter: { lowStockThreshold: null } },
      ]);
      expect((await updateLogs(row.id))[0].safeBefore).toEqual({ lowStockThreshold: null });
    });

    it('rejects an empty body, or an alert level of 0, with 400', async () => {
      const admin = await person('admin');
      const { org, row } = await rowFor(admin, 'ORG_ADMIN');

      await update(org.id, row.id, admin, {}).expect(400);
      await update(org.id, row.id, admin, { lowStockThreshold: '0' }).expect(400);
      await expect(updateLogs(row.id)).resolves.toEqual([]);
    });

    // Checklist test 7.
    it('denies STAFF editing inventory with 403', async () => {
      const staff = await person('staff');
      const { org, row } = await rowFor(staff, 'STAFF');

      await update(org.id, row.id, staff, { availableQuantity: '0' }).expect(403);
      await update(org.id, row.id, staff, { lowStockThreshold: '10' }).expect(403);
      expect((await prisma.organizationInventory.findUniqueOrThrow({ where: { id: row.id } })).availableQuantity.toString()).toBe('120.5');
    });

    it("is 404 for another organization's row, and 400 for any field other than the quantity or alert level", async () => {
      const admin = await person('admin');
      const other = await person('other');
      const { org, row } = await rowFor(admin, 'ORG_ADMIN');
      const { row: foreign } = await rowFor(other, 'ORG_ADMIN');

      await update(org.id, foreign.id, admin, { availableQuantity: '1' }).expect(404);
      await update(org.id, row.id, admin, { availableQuantity: '1', unit: 'pack' }).expect(400);
      await update(org.id, row.id, admin, { availableQuantity: '1', name: 'Flour' }).expect(400);
      await update(org.id, row.id, admin, { availableQuantity: '-5' }).expect(400);
    });

    it('never loses an update when two edits race: a 409 or a consistent log trail', async () => {
      const first = await person('first');
      const second = await person('second');
      const { org, row } = await rowFor(first, 'ORG_ADMIN');
      await prisma.organizationMembership.create({ data: { organizationId: org.id, accountId: second.accountId, role: 'COORDINATOR' } });

      const results = await Promise.all([
        update(org.id, row.id, first, { availableQuantity: '300' }),
        update(org.id, row.id, second, { availableQuantity: '400' }),
      ]);
      const statuses = results.map((r) => r.status);

      expect(statuses.every((status) => status === 200 || status === 409)).toBe(true);
      expect(statuses).toContain(200);

      const logs = await updateLogs(row.id);
      expect(logs).toHaveLength(statuses.filter((status) => status === 200).length);
      expect(logs[0].safeBefore).toEqual({ availableQuantity: '120.5' });
      if (logs.length === 2) expect(logs[1].safeBefore).toEqual(logs[0].safeAfter);

      const final = await prisma.organizationInventory.findUniqueOrThrow({ where: { id: row.id } });
      expect(logs.at(-1)?.safeAfter).toEqual({ availableQuantity: final.availableQuantity.toString() });
    });
  });
});
