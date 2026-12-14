import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { API, ORIGIN, bootstrapAdmin, createTestApp, login, register, resetDatabase, seeded, testAdmin } from './e2e/helpers.js';

type Session = { cookie: string; csrfToken: string };

// Organization sites (2026-12-14): declared when applying, listed to members, and the only places its stock may be held.
describe('Organization sites (e2e)', () => {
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

  const send = (method: 'post' | 'get', path: string, { cookie, csrfToken }: Session, body?: object) => {
    const call = request(app.getHttpServer())[method](`${API}${path}`).set('Cookie', cookie);
    return method === 'get' ? call : call.set('Origin', ORIGIN).set('X-CSRF-Token', csrfToken).send(body);
  };

  const warehouse = { name: 'Synthetic warehouse', publicAddress: 'Jalan Contoh 1, Kuantan, Pahang', area: 'Kuantan', latitude: 3.81, longitude: 103.33 };
  const hall = { name: 'Synthetic hall', publicAddress: 'Jalan Contoh 2, Pekan, Pahang', latitude: 3.49, longitude: 103.39 };
  const application = { name: 'Synthetic Relief', type: 'NGO', verificationEvidenceRef: 'Synthetic registration PPM-001' };
  const rice = { categoryId: seeded.food, name: 'Rice', unit: 'kg', availableQuantity: '100' };

  // Applies with these sites, is approved, and signs in again to pick up the ORG_ADMIN membership.
  async function verifiedOrganization(email: string, sites: object[]) {
    await register(app, { email, displayName: email }).expect(201);
    const applicant = await login(app, { email });
    const applied = await send('post', '/organizations', applicant, { ...application, name: `${email} Relief`, sites }).expect(201);
    const admin = await login(app, testAdmin);
    await send('post', `/admin/organizations/${applied.body.id}/approve`, admin, { reason: 'Checked' }).expect(204);
    return { orgId: applied.body.id as string, session: await login(app, { email }), application: applied.body };
  }

  it('keeps the declared sites with the application and lists them to members, not in the shared places', async () => {
    await bootstrapAdmin(app).expect(201);
    const { orgId, session, application: applied } = await verifiedOrganization('sites@example.com', [warehouse, hall]);

    expect(applied.sites).toEqual([
      { id: expect.any(String), ...hall, area: null },
      { id: expect.any(String), ...warehouse },
    ]);
    const sites = await send('get', `/organizations/${orgId}/sites`, session).expect(200);
    expect(sites.body.items.map((s: { name: string }) => s.name)).toEqual(['Synthetic hall', 'Synthetic warehouse']);

    const shared = await request(app.getHttpServer()).get(`${API}/locations`).expect(200);
    expect(shared.body.items.some((l: { name: string }) => l.name.startsWith('Synthetic'))).toBe(false);
  });

  it('holds stock only at its own sites once it has any', async () => {
    await bootstrapAdmin(app).expect(201);
    const mine = await verifiedOrganization('mine@example.com', [warehouse]);
    const other = await verifiedOrganization('other@example.com', [hall]);
    const [mySite] = (await send('get', `/organizations/${mine.orgId}/sites`, mine.session).expect(200)).body.items;
    const [otherSite] = (await send('get', `/organizations/${other.orgId}/sites`, other.session).expect(200)).body.items;

    await send('post', `/organizations/${mine.orgId}/inventory`, mine.session, { ...rice, locationId: mySite.id }).expect(201);
    const shared = await send('post', `/organizations/${mine.orgId}/inventory`, mine.session, { ...rice, locationId: seeded.bukitJalil }).expect(400);
    expect(shared.body.message).toBe('Unknown location');
    await send('post', `/organizations/${mine.orgId}/inventory`, mine.session, { ...rice, locationId: otherSite.id }).expect(400);
  });

  it('lets an organization without sites use the shared places', async () => {
    await bootstrapAdmin(app).expect(201);
    const { orgId, session } = await verifiedOrganization('nosites@example.com', []);
    expect((await send('get', `/organizations/${orgId}/sites`, session).expect(200)).body.items).toEqual([]);
    await send('post', `/organizations/${orgId}/inventory`, session, { ...rice, locationId: seeded.bukitJalil }).expect(201);
  });

  it('lets stock editors add a site later, up to ten, and then only those sites hold stock', async () => {
    await bootstrapAdmin(app).expect(201);
    const { orgId, session } = await verifiedOrganization('later@example.com', []);

    const added = await send('post', `/organizations/${orgId}/sites`, session, warehouse).expect(201);
    expect(added.body).toEqual({ id: expect.any(String), ...warehouse });
    expect((await send('get', `/organizations/${orgId}/sites`, session).expect(200)).body.items).toEqual([added.body]);
    await send('post', `/organizations/${orgId}/inventory`, session, { ...rice, locationId: seeded.bukitJalil }).expect(400);
    await send('post', `/organizations/${orgId}/inventory`, session, { ...rice, locationId: added.body.id }).expect(201);

    await send('post', `/organizations/${orgId}/sites`, session, { ...warehouse, latitude: 51.5, longitude: -0.12 }).expect(400);
    for (let i = 1; i < 10; i++) await send('post', `/organizations/${orgId}/sites`, session, { ...hall, name: `Hall ${i}` }).expect(201);
    const full = await send('post', `/organizations/${orgId}/sites`, session, hall).expect(409);
    expect(full.body.message).toBe('An organization can have at most 10 sites');
  });

  it('refuses a new site from someone outside the organization', async () => {
    await bootstrapAdmin(app).expect(201);
    const { orgId } = await verifiedOrganization('owner@example.com', []);
    await register(app, { email: 'outsider@example.com', displayName: 'outsider' }).expect(201);
    const outsider = await login(app, { email: 'outsider@example.com' });
    await send('post', `/organizations/${orgId}/sites`, outsider, warehouse).expect(403);
    expect(await prisma.location.count({ where: { organizationId: orgId } })).toBe(0);
  });

  it('refuses a site outside Malaysia or more than ten', async () => {
    await register(app, { email: 'far@example.com', displayName: 'far' }).expect(201);
    const applicant = await login(app, { email: 'far@example.com' });
    await send('post', '/organizations', applicant, { ...application, sites: [{ ...warehouse, latitude: 51.5, longitude: -0.12 }] }).expect(400);
    await send('post', '/organizations', applicant, { ...application, sites: Array.from({ length: 11 }, (_, i) => ({ ...warehouse, name: `Site ${i}` })) }).expect(400);
    expect(await prisma.location.count({ where: { organizationId: { not: null } } })).toBe(0);
  });
});
