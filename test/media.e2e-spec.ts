import type { INestApplication } from '@nestjs/common';
import sharp from 'sharp';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import type { MembershipRole } from '../src/generated/prisma/enums.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { API, ORIGIN, bootstrapAdmin, createTestApp, login, register, resetDatabase, seeded, testAdmin } from './e2e/helpers.js';

type Session = { cookie: string; csrfToken: string };
type Person = Session & { accountId: string };

// Test images made on the fly, so no binary fixtures are committed.
const png = (width = 600, height = 400) => sharp({ create: { width, height, channels: 3, background: '#4a6a5c' } }).png().toBuffer();
// A phone-style photo: EXIF with a GPS position, which must never be stored.
const jpegWithGps = () =>
  sharp({ create: { width: 900, height: 600, channels: 3, background: '#8a5e3f' } })
    .withExif({ IFD0: { Make: 'Synthetic Camera' }, IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '3/1 8/1 0/1', GPSLongitudeRef: 'E', GPSLongitude: '101/1 41/1 0/1' } })
    .jpeg()
    .toBuffer();

describe('Images (e2e)', () => {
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

  async function organization(members: [Person, MembershipRole][], name = 'Relief Org') {
    const org = await prisma.organization.create({ data: { applicantId: members[0][0].accountId, name, type: 'NGO', verificationStatus: 'VERIFIED' } });
    for (const [who, role] of members) await prisma.organizationMembership.create({ data: { organizationId: org.id, accountId: who.accountId, role } });
    return org;
  }

  const upload = (path: string, { cookie, csrfToken }: Session, file: Buffer, filename = 'picture.png', contentType = 'image/png') =>
    request(app.getHttpServer())
      .put(`${API}${path}`)
      .set('Cookie', cookie)
      .set('Origin', ORIGIN)
      .set('X-CSRF-Token', csrfToken)
      .attach('file', file, { filename, contentType });

  const remove = (path: string, { cookie, csrfToken }: Session) =>
    request(app.getHttpServer()).delete(`${API}${path}`).set('Cookie', cookie).set('Origin', ORIGIN).set('X-CSRF-Token', csrfToken);

  // A media URL from the local driver is a path under this API; fetch it back as bytes.
  const fetchImage = (url: string) =>
    request(app.getHttpServer())
      .get(url)
      .buffer(true)
      .parse((res, done) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => done(null, Buffer.concat(chunks)));
      });

  const me = ({ cookie }: Session) => request(app.getHttpServer()).get(`${API}/auth/me`).set('Cookie', cookie).expect(200);

  describe('profile pictures', () => {
    it('stores an upright 256×256 WebP, shows it on /auth/me, replaces it and removes it', async () => {
      const member = await person('member');

      const first = await upload('/auth/me/avatar', member, await png()).expect(200);
      expect(first.body.url).toMatch(/^\/api\/v1\/media\/[0-9a-f-]{36}\.webp$/);
      const stored = await fetchImage(first.body.url).expect(200);
      expect(stored.headers['content-type']).toBe('image/webp');
      await expect(sharp(stored.body as Buffer).metadata()).resolves.toMatchObject({ format: 'webp', width: 256, height: 256 });
      expect((await me(member)).body.avatarUrl).toBe(first.body.url);

      // Replacing deletes the old file.
      const second = await upload('/auth/me/avatar', member, await png(300, 300)).expect(200);
      expect(second.body.url).not.toBe(first.body.url);
      await fetchImage(first.body.url).expect(404);

      await remove('/auth/me/avatar', member).expect(204);
      expect((await me(member)).body.avatarUrl).toBeNull();
      await fetchImage(second.body.url).expect(404);
    });

    it('strips EXIF, including the GPS position, from a phone photo', async () => {
      const member = await person('member');
      const photo = await jpegWithGps();
      expect((await sharp(photo).metadata()).exif).toBeDefined();

      const res = await upload('/auth/me/avatar', member, photo, 'IMG_0001.jpg', 'image/jpeg').expect(200);

      const metadata = await sharp((await fetchImage(res.body.url).expect(200)).body as Buffer).metadata();
      expect(metadata.format).toBe('webp');
      expect(metadata.exif).toBeUndefined();
      expect(metadata.xmp).toBeUndefined();
    });

    it('judges the file by its bytes: a renamed text file, a GIF, a missing file and an oversized file are refused', async () => {
      const member = await person('member');

      const renamed = await upload('/auth/me/avatar', member, Buffer.from('not really a picture'), 'photo.jpg', 'image/jpeg').expect(400);
      expect(renamed.body.message).toBe('Upload a JPEG, PNG or WebP image');
      const gif = await sharp({ create: { width: 10, height: 10, channels: 3, background: '#000' } }).gif().toBuffer();
      await upload('/auth/me/avatar', member, gif, 'a.gif', 'image/gif').expect(400);
      await request(app.getHttpServer()).put(`${API}/auth/me/avatar`).set('Cookie', member.cookie).set('Origin', ORIGIN).set('X-CSRF-Token', member.csrfToken).expect(400);
      await upload('/auth/me/avatar', member, Buffer.alloc(5 * 1024 * 1024 + 1, 1)).expect(413);
      // Writes still need the CSRF token.
      await request(app.getHttpServer()).put(`${API}/auth/me/avatar`).set('Cookie', member.cookie).set('Origin', ORIGIN).attach('file', await png(), 'a.png').expect(403);

      await expect(prisma.account.findUniqueOrThrow({ where: { id: member.accountId } })).resolves.toMatchObject({ avatarKey: null });
    });
  });

  describe('organization logos', () => {
    it('lets only an active ORG_ADMIN change it, logged with its hash, and shows it in the public directory', async () => {
      const orgAdmin = await person('orgadmin');
      const staff = await person('staff');
      const former = await person('former');
      const org = await organization([[orgAdmin, 'ORG_ADMIN'], [staff, 'STAFF']]);
      await prisma.organizationMembership.create({ data: { organizationId: org.id, accountId: former.accountId, role: 'ORG_ADMIN', status: 'INACTIVE', endedAt: new Date() } });

      await upload(`/organizations/${org.id}/logo`, staff, await png()).expect(403);
      await upload(`/organizations/${org.id}/logo`, former, await png()).expect(403);
      const res = await upload(`/organizations/${org.id}/logo`, orgAdmin, await png()).expect(200);

      const directory = await request(app.getHttpServer()).get(`${API}/organizations`).expect(200);
      expect(directory.body.items).toMatchObject([{ id: org.id, logoUrl: res.body.url }]);
      const [log] = await prisma.activityLog.findMany({ where: { action: 'ORGANIZATION_LOGO_CHANGED' } });
      expect(log).toMatchObject({ actorId: orgAdmin.accountId, subjectId: org.id, safeAfter: { sha256: expect.stringMatching(/^[0-9a-f]{64}$/) } });

      await remove(`/organizations/${org.id}/logo`, orgAdmin).expect(204);
      await expect(prisma.activityLog.findMany({ where: { action: 'ORGANIZATION_LOGO_CHANGED' }, orderBy: { occurredAt: 'asc' } })).resolves.toMatchObject([{}, { safeAfter: { sha256: null } }]);
    });
  });

  describe('event covers', () => {
    it('lets the system admin set a 1600×900 cover, refuses members, and shows it publicly without any avatar', async () => {
      const creator = await person('creator');
      await upload('/auth/me/avatar', creator, await png()).expect(200);
      const leadOrg = await organization([[creator, 'LEAD_COORDINATOR']]);
      const event = await prisma.event.create({ data: { createdById: creator.accountId, title: 'Simulated flood relief', status: 'ACTIVE' } });
      await prisma.eventParticipation.create({
        data: { eventId: event.id, organizationId: leadOrg.id, invitedById: creator.accountId, acceptedById: creator.accountId, acceptedLeadId: creator.accountId, role: 'LEAD', status: 'ACTIVE' },
      });
      await bootstrapAdmin(app).expect(201);
      const admin = await login(app, testAdmin);

      await upload(`/admin/events/${event.id}/cover`, creator, await png()).expect(403);
      await upload('/admin/events/019a4b00-0000-7000-8000-00000000ffff/cover', admin, await png()).expect(404);
      const res = await upload(`/admin/events/${event.id}/cover`, admin, await jpegWithGps(), 'cover.jpg', 'image/jpeg').expect(200);
      await expect(sharp((await fetchImage(res.body.url).expect(200)).body as Buffer).metadata()).resolves.toMatchObject({ width: 1600, height: 900 });

      const publicEvent = await request(app.getHttpServer()).get(`${API}/public/events/${event.id}`).expect(200);
      expect(publicEvent.body.event.coverUrl).toBe(res.body.url);
      // The lead's profile picture is for signed-in viewers only.
      expect(JSON.stringify(publicEvent.body)).not.toContain('avatarUrl');
      await expect(prisma.activityLog.count({ where: { action: 'EVENT_COVER_CHANGED' } })).resolves.toBe(1);
    });
  });

  describe('item pictures', () => {
    it('lets inventory editors picture their own rows: STAFF gets 403 and another organization’s row 404', async () => {
      const coordinator = await person('coordinator');
      const staff = await person('staff');
      const other = await person('other');
      const org = await organization([[coordinator, 'COORDINATOR'], [staff, 'STAFF']]);
      const otherOrg = await organization([[other, 'ORG_ADMIN']], 'Other Org');
      const row = await prisma.organizationInventory.create({ data: { organizationId: org.id, categoryId: seeded.food, locationId: seeded.bukitJalil, name: 'Rice', unit: 'kg', availableQuantity: '10' } });
      const foreign = await prisma.organizationInventory.create({ data: { organizationId: otherOrg.id, categoryId: seeded.food, locationId: seeded.bukitJalil, name: 'Rice', unit: 'kg', availableQuantity: '10' } });

      await upload(`/organizations/${org.id}/inventory/${row.id}/image`, staff, await png()).expect(403);
      await upload(`/organizations/${org.id}/inventory/${foreign.id}/image`, coordinator, await png()).expect(404);
      const res = await upload(`/organizations/${org.id}/inventory/${row.id}/image`, coordinator, await png(1600, 400)).expect(200);

      // Longest side 800, aspect ratio kept.
      await expect(sharp((await fetchImage(res.body.url).expect(200)).body as Buffer).metadata()).resolves.toMatchObject({ width: 800, height: 200 });
      const list = await request(app.getHttpServer()).get(`${API}/organizations/${org.id}/inventory`).set('Cookie', staff.cookie).expect(200);
      expect(list.body.items).toMatchObject([{ id: row.id, imageUrl: res.body.url }]);
      await expect(prisma.activityLog.count({ where: { action: 'INVENTORY_IMAGE_CHANGED', subjectId: row.id } })).resolves.toBe(1);

      await remove(`/organizations/${org.id}/inventory/${row.id}/image`, coordinator).expect(204);
      await expect(prisma.organizationInventory.findUniqueOrThrow({ where: { id: row.id } })).resolves.toMatchObject({ imageKey: null });
    });
  });
});
