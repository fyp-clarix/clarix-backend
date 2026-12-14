import type { INestApplication } from '@nestjs/common';
import sharp from 'sharp';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import type { MembershipRole } from '../src/generated/prisma/enums.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  API,
  ORIGIN,
  bootstrapAdmin,
  createTestApp,
  login,
  register,
  resetDatabase,
  seeded,
  testAdmin,
} from './e2e/helpers.js';

type Session = { cookie: string; csrfToken: string };
type Person = Session & { accountId: string };
type Member = Person & { membershipId: string };

// Seeded by prisma/seed-lookup.sql alongside the categories in helpers.ts.
const cleanup = '019a4b00-0000-7000-8000-000000000007'; // unit: person
const transport = '019a4b00-0000-7000-8000-000000000008'; // units: truck, van, boat

// Proof photos made on the fly, so no binary fixtures are committed.
const makePhoto = () =>
  sharp({
    create: { width: 640, height: 480, channels: 3, background: '#5c6f7a' },
  })
    .jpeg()
    .toBuffer();

describe('Manual allocation and missions (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let photo: Buffer;
  let stockRows = 0;

  beforeAll(async () => {
    app = await createTestApp();
    prisma = app.get(PrismaService);
    photo = await makePhoto();
  });

  beforeEach(async () => {
    await resetDatabase(app);
  });

  afterAll(async () => {
    await app.close();
  });

  async function person(name: string): Promise<Person> {
    const email = `${name}@example.com`;
    const created = await register(app, { email, displayName: name }).expect(
      201,
    );
    return {
      accountId: created.body.id as string,
      ...(await login(app, { email })),
    };
  }

  // Set up directly: organizations, members, events and stock declaration are covered by their own specs.
  async function organization(
    name: string,
    members: [Person, MembershipRole, { volunteer?: boolean }?][],
  ) {
    const org = await prisma.organization.create({
      data: {
        applicantId: members[0][0].accountId,
        name,
        type: 'NGO',
        verificationStatus: 'VERIFIED',
      },
    });
    const people: Member[] = [];
    for (const [who, role, options] of members) {
      const membership = await prisma.organizationMembership.create({
        data: {
          organizationId: org.id,
          accountId: who.accountId,
          role,
          volunteerEnabled: options?.volunteer ?? false,
        },
      });
      people.push({ ...who, membershipId: membership.id });
    }
    return { id: org.id, people };
  }

  async function event(creator: Person, participants: { id: string }[]) {
    const created = await prisma.event.create({
      data: {
        createdById: creator.accountId,
        title: 'Simulated flood relief',
        status: 'ACTIVE',
      },
    });
    const participations = new Map<string, string>();
    for (const [index, org] of participants.entries()) {
      const row = await prisma.eventParticipation.create({
        data: {
          eventId: created.id,
          organizationId: org.id,
          invitedById: creator.accountId,
          role: index === 0 ? 'LEAD' : 'PARTICIPANT',
          status: 'ACTIVE',
          acceptedAt: new Date(),
        },
      });
      participations.set(org.id, row.id);
    }
    return { id: created.id, participations };
  }

  // An inventory row declared to the event; returns the contribution id.
  async function stock(
    ev: { participations: Map<string, string> },
    orgId: string,
    quantity: string,
    categoryId: string = seeded.food,
    unit = 'pack',
  ) {
    const inventory = await prisma.organizationInventory.create({
      data: {
        organizationId: orgId,
        categoryId,
        locationId: seeded.bukitJalil,
        name: `Stock ${++stockRows}`,
        unit,
        availableQuantity: '0',
      },
    });
    const contribution = await prisma.eventStockContribution.create({
      data: {
        participationId: ev.participations.get(orgId)!,
        inventoryId: inventory.id,
        contributedQuantity: quantity,
        remainingQuantity: quantity,
      },
    });
    return contribution.id;
  }

  const send = (
    method: 'post' | 'get',
    path: string,
    { cookie, csrfToken }: Session,
    body?: object,
  ) => {
    const req = request(app.getHttpServer())
      [method](`${API}${path}`)
      .set('Cookie', cookie);
    return method === 'get'
      ? req
      : req
          .set('Origin', ORIGIN)
          .set('X-CSRF-Token', csrfToken)
          .send(body ?? {});
  };

  // The test world: an active event led by Lead Org, with Partner Org and Second Org declaring stock;
  // Outsider Org takes no part. The member asks for 100 food packs.
  async function world() {
    const creator = await person('creator');
    const member = await person('member');
    const lead = await organization('Lead Org', [
      [await person('lead'), 'LEAD_COORDINATOR'],
      [await person('leadstaff'), 'STAFF'],
      [await person('leadadmin'), 'ORG_ADMIN'],
      [await person('leadcoordinator'), 'COORDINATOR'],
    ]);
    const partner = await organization('Partner Org', [
      [await person('coordinator'), 'COORDINATOR'],
      [await person('staff'), 'STAFF'],
      [await person('orgadmin'), 'ORG_ADMIN'],
      [await person('vol1'), 'STAFF', { volunteer: true }],
      [await person('vol2'), 'STAFF', { volunteer: true }],
      [await person('vol3'), 'STAFF', { volunteer: true }],
    ]);
    const second = await organization('Second Org', [
      [await person('second'), 'COORDINATOR'],
      [await person('vol4'), 'STAFF', { volunteer: true }],
    ]);
    const outsider = await organization('Outsider Org', [
      [await person('outsider'), 'LEAD_COORDINATOR'],
      [await person('outvol'), 'STAFF', { volunteer: true }],
    ]);
    const ev = await event(creator, [lead, partner, second]);

    const [leadCoordinator, leadStaff, leadAdmin, leadCoord] = lead.people;
    const [coordinator, staff, orgAdmin, vol1, vol2, vol3] = partner.people;
    const [secondCoordinator, vol4] = second.people;
    const [outsiderLead, outsiderVolunteer] = outsider.people;
    return {
      member,
      ev,
      lead,
      partner,
      second,
      outsider,
      leadCoordinator,
      leadStaff,
      leadAdmin,
      leadCoord,
      coordinator,
      staff,
      orgAdmin,
      vol1,
      vol2,
      vol3,
      secondCoordinator,
      vol4,
      outsiderLead,
      outsiderVolunteer,
    };
  }

  type World = Awaited<ReturnType<typeof world>>;

  const needs = (items: object[]) => ({
    title: 'Food for evacuees',
    description: 'Synthetic request at the relief point.',
    locationId: seeded.bukitJalil,
    items,
  });
  const food = (target = '100') => ({
    categoryId: seeded.food,
    description: 'Family food packs',
    targetQuantity: target,
    unit: 'pack',
  });

  async function ask(w: World, items: object[] = [food()]) {
    const res = await send(
      'post',
      `/events/${w.ev.id}/requests`,
      w.member,
      needs(items),
    ).expect(201);
    return {
      requestId: res.body.id as string,
      itemIds: (res.body.items as { id: string }[]).map((i) => i.id),
    };
  }

  const propose = (
    w: World,
    stockContributionId: string,
    itemId: string,
    quantity: string,
    who: Member = w.leadCoordinator,
    orgId = w.lead.id,
  ) =>
    send('post', `/organizations/${orgId}/events/${w.ev.id}/assignments`, who, {
      stockContributionId,
      itemId,
      quantity,
    });

  const decide = (
    who: Member,
    orgId: string,
    assignmentId: string,
    decision: 'accept' | 'reject' = 'accept',
  ) =>
    send(
      'post',
      `/organizations/${orgId}/event-assignments/${assignmentId}/${decision}`,
      who,
    );

  // Proposed by the lead and accepted by the owner; returns the mission id.
  async function portion(
    w: World,
    owner: { id: string; coordinator: Member },
    contributionId: string,
    itemId: string,
    quantity: string,
  ) {
    const proposed = await propose(w, contributionId, itemId, quantity).expect(
      201,
    );
    const accepted = await decide(
      owner.coordinator,
      owner.id,
      proposed.body.id,
    ).expect(200);
    return accepted.body.missionId as string;
  }

  const offer = (
    who: Member,
    orgId: string,
    missionId: string,
    volunteer: Member,
  ) =>
    send(
      'post',
      `/organizations/${orgId}/missions/${missionId}/volunteers`,
      who,
      { membershipId: volunteer.membershipId },
    );

  const offerId = (
    mission: { volunteers: { id: string; membershipId: string }[] },
    volunteer: Member,
  ) =>
    mission.volunteers.find((v) => v.membershipId === volunteer.membershipId)!
      .id;

  // Offered by the owner's coordinator and accepted by the volunteer, which starts the mission.
  async function staffed(
    owner: { id: string; coordinator: Member },
    missionId: string,
    volunteer: Member,
  ) {
    const offered = await offer(
      owner.coordinator,
      owner.id,
      missionId,
      volunteer,
    ).expect(201);
    await send(
      'post',
      `/volunteer-assignments/${offerId(offered.body, volunteer)}/accept`,
      volunteer,
    ).expect(200);
  }

  // Not async: returning the supertest Test keeps .expect() chainable.
  function complete(
    missionId: string,
    { cookie, csrfToken }: Session,
    photos = 2,
  ) {
    const req = request(app.getHttpServer())
      .post(`${API}/missions/${missionId}/completion`)
      .set('Cookie', cookie)
      .set('Origin', ORIGIN)
      .set('X-CSRF-Token', csrfToken);
    for (let i = 0; i < photos; i++)
      req.attach('photos', photo, {
        filename: `proof-${i}.jpg`,
        contentType: 'image/jpeg',
      });
    return req;
  }

  const cancel = (
    missionId: string,
    who: Session,
    reason = 'The road to the relief point is closed by flooding.',
  ) => send('post', `/missions/${missionId}/cancel`, who, { reason });

  const remaining = async (contributionId: string) =>
    (
      await prisma.eventStockContribution.findUniqueOrThrow({
        where: { id: contributionId },
      })
    ).remainingQuantity.toString();

  const itemOf = async (w: World, requestId: string) =>
    (await send('get', `/requests/${requestId}`, w.member).expect(200)).body
      .items[0];

  const owners = (w: World) => ({
    partner: { id: w.partner.id, coordinator: w.coordinator },
    second: { id: w.second.id, coordinator: w.secondCoordinator },
  });

  it('1. covers a 100-pack item with 40 and 60 from two organizations, completing both without over-commitment', async () => {
    const w = await world();
    const { partner, second } = owners(w);
    const { requestId, itemIds } = await ask(w);
    const partnerStock = await stock(w.ev, w.partner.id, '50');
    const secondStock = await stock(w.ev, w.second.id, '80');

    const first = await portion(w, partner, partnerStock, itemIds[0], '40');
    const other = await portion(w, second, secondStock, itemIds[0], '60');
    await expect(remaining(partnerStock)).resolves.toBe('10');
    await expect(remaining(secondStock)).resolves.toBe('20');
    expect((await itemOf(w, requestId)).progress).toEqual({
      completedQuantity: '0',
      committedQuantity: '100',
      pendingQuantity: '0',
      availableQuantity: '0',
    });

    // The item is fully reserved: not one more pack can be proposed.
    await propose(w, partnerStock, itemIds[0], '1').expect(409);

    await staffed(partner, first, w.vol1);
    await staffed(second, other, w.vol4);
    await complete(first, w.vol1).expect(200);
    expect((await itemOf(w, requestId)).status).toBe('OPEN');

    // The second mission's page sees the item split into portions: the first done, its own still on the way.
    const portions = (
      await send('get', `/missions/${other}/item-portions`, w.vol4).expect(200)
    ).body;
    expect(portions).toMatchObject({ target: '100', unit: 'pack' });
    expect(
      portions.items.map(
        (p: { quantity: string; state: string; mine: boolean }) => [
          p.quantity,
          p.state,
          p.mine,
        ],
      ),
    ).toEqual([
      ['40', 'DONE', false],
      ['60', 'ON_THE_WAY', true],
    ]);
    await send('get', `/missions/${other}/item-portions`, w.member).expect(200); // the requester may see it too
    const done = await complete(other, w.vol4).expect(200);
    expect(done.body).toMatchObject({
      status: 'COMPLETED',
      commitment: { status: 'COMPLETED', acceptedQuantity: '60' },
    });

    const item = await itemOf(w, requestId);
    expect(item).toMatchObject({
      status: 'TARGET_MET',
      progress: {
        completedQuantity: '100',
        committedQuantity: '0',
        pendingQuantity: '0',
        availableQuantity: '0',
      },
      proof: {
        completedPortions: 2,
        photoCount: 4,
        label: 'contributor-submitted',
      },
    });
    await expect(
      prisma.aidRequest.findUniqueOrThrow({ where: { id: requestId } }),
    ).resolves.toMatchObject({ status: 'TARGET_MET' });
    const missions = await send(
      'get',
      `/requests/${requestId}/missions`,
      w.member,
    ).expect(200);
    expect(missions.body.items).toHaveLength(2);
  });

  // 2026-12-14: the event workdesk's mission map. The lead sees every mission in its event, an organization taking part
  // its own, and each mission carries its request's point and the site its stock left from.
  // 2026-12-14: every member of an organization taking part reads the event's allocations; only the lead's
  // coordinators propose.
  it("1d. shows an event's allocations to every organization taking part, not to outsiders", async () => {
    const w = await world();
    const { itemIds } = await ask(w);
    const partnerStock = await stock(w.ev, w.partner.id, '50');
    await propose(w, partnerStock, itemIds[0], '10').expect(201);
    const list = (orgId: string, who: Member) =>
      send('get', `/organizations/${orgId}/events/${w.ev.id}/assignments`, who);

    for (const [orgId, who] of [
      [w.lead.id, w.leadStaff],
      [w.partner.id, w.staff],
    ] as const) {
      const body = (await list(orgId, who).expect(200)).body;
      expect(body.items).toHaveLength(1);
    }
    await list(w.outsider.id, w.outsiderLead).expect(403);
    await propose(
      w,
      partnerStock,
      itemIds[0],
      '10',
      w.staff,
      w.partner.id,
    ).expect(403);
  });

  it("1b. lists an event's missions for the lead (all) and a participant (its own), with their points", async () => {
    const w = await world();
    const { partner, second } = owners(w);
    const { itemIds } = await ask(w);
    const partnerMission = await portion(
      w,
      partner,
      await stock(w.ev, w.partner.id, '50'),
      itemIds[0],
      '40',
    );
    const secondMission = await portion(
      w,
      second,
      await stock(w.ev, w.second.id, '80'),
      itemIds[0],
      '60',
    );
    const list = (orgId: string, who: Member) =>
      send('get', `/organizations/${orgId}/events/${w.ev.id}/missions`, who);

    const all = (await list(w.lead.id, w.leadStaff).expect(200)).body;
    expect(all.items.map((m: { id: string }) => m.id).sort()).toEqual(
      [partnerMission, secondMission].sort(),
    );
    const own = (await list(w.partner.id, w.staff).expect(200)).body;
    expect(own.items.map((m: { id: string }) => m.id)).toEqual([
      partnerMission,
    ]);
    await list(w.outsider.id, w.outsiderLead).expect(403);

    const bukitJalil = await prisma.location.findUniqueOrThrow({
      where: { id: seeded.bukitJalil },
    });
    const point = {
      id: bukitJalil.id,
      latitude: bukitJalil.latitude.toNumber(),
      longitude: bukitJalil.longitude.toNumber(),
    };
    expect(own.items[0].request.location).toMatchObject(point);
    expect(own.items[0].origin).toMatchObject(point);
  });

  // 2026-12-14: an organization never proposes to itself. The lead's own stock is committed at once, as a mission.
  it("1c. commits the lead's own stock at once, with its mission, and still checks the stock", async () => {
    const w = await world();
    const { requestId, itemIds } = await ask(w);
    const own = await stock(w.ev, w.lead.id, '30');

    const committed = await propose(w, own, itemIds[0], '25').expect(201);
    expect(committed.body).toMatchObject({
      status: 'OWNER_ACCEPTED',
      quantity: '25',
      stock: { owner: { id: w.lead.id }, remainingQuantity: '5' },
    });
    expect(committed.body.missionId).toEqual(expect.any(String));
    expect((await itemOf(w, requestId)).progress).toMatchObject({
      committedQuantity: '25',
      availableQuantity: '75',
    });

    // Nothing waits on the lead to decide, and the stock it has left still limits it.
    const waiting = await send(
      'get',
      `/organizations/${w.lead.id}/event-assignments`,
      w.leadCoordinator,
    ).expect(200);
    expect(waiting.body.total).toBe(0);
    await propose(w, own, itemIds[0], '6').expect(409);
    await expect(remaining(own)).resolves.toBe('5');

    const mission = await send(
      'get',
      `/missions/${committed.body.missionId}`,
      w.leadCoordinator,
    ).expect(200);
    expect(mission.body).toMatchObject({
      status: 'CREATED',
      contributor: { id: w.lead.id },
    });
  });

  it('2. lets only one of two concurrent acceptances reserve what the item needs or the stock has', async () => {
    const w = await world();
    const { requestId, itemIds } = await ask(w, [
      food(),
      { ...food('100'), description: 'More packs' },
    ]);
    const partnerStock = await stock(w.ev, w.partner.id, '70');
    const secondStock = await stock(w.ev, w.second.id, '70');

    // Over the item: 70 + 70 proposed for a 100-pack need, accepted by the two owners at once.
    const a = await propose(w, partnerStock, itemIds[0], '70').expect(201);
    const b = await propose(w, secondStock, itemIds[0], '70').expect(201);
    const item = await Promise.all([
      decide(w.coordinator, w.partner.id, a.body.id),
      decide(w.secondCoordinator, w.second.id, b.body.id),
    ]);
    expect(item.map((r) => r.status).sort((x, y) => x - y)).toEqual([200, 409]);
    expect((await itemOf(w, requestId)).progress.committedQuantity).toBe('70');

    // Over the stock: 40 + 40 from one 70-pack contribution, for two items, accepted at once.
    const fresh = await stock(w.ev, w.partner.id, '70');
    const c = await propose(w, fresh, itemIds[1], '40').expect(201);
    const d = await propose(w, fresh, itemIds[1], '40').expect(201);
    const owned = await Promise.all([
      decide(w.coordinator, w.partner.id, c.body.id),
      decide(w.coordinator, w.partner.id, d.body.id),
    ]);
    expect(owned.map((r) => r.status).sort((x, y) => x - y)).toEqual([
      200, 409,
    ]);
    await expect(remaining(fresh)).resolves.toBe('30');
    await expect(prisma.commitment.count()).resolves.toBe(2);
    await expect(prisma.mission.count()).resolves.toBe(2);
  });

  it("3. refuses STAFF of the owner and coordinators of other organizations, and lets the owner's org admin decide", async () => {
    const w = await world();
    const { itemIds } = await ask(w);
    const partnerStock = await stock(w.ev, w.partner.id, '50');
    const proposed = await propose(w, partnerStock, itemIds[0], '40').expect(
      201,
    );

    // Only the lead organization's LEAD_COORDINATORs and COORDINATORs (2026-12-14) propose and withdraw.
    const byCoordinator = await propose(
      w,
      partnerStock,
      itemIds[0],
      '5',
      w.leadCoord,
    ).expect(201);
    await send(
      'post',
      `/organizations/${w.lead.id}/events/${w.ev.id}/assignments/${byCoordinator.body.id}/withdraw`,
      w.leadCoord,
    ).expect(200);
    // A participant's coordinators commit only their own stock (2026-12-14): another's stays the lead's to propose.
    const secondStock = await stock(w.ev, w.second.id, '30');
    await propose(
      w,
      secondStock,
      itemIds[0],
      '10',
      w.coordinator,
      w.partner.id,
    ).expect(403);
    await propose(
      w,
      partnerStock,
      itemIds[0],
      '10',
      w.staff,
      w.partner.id,
    ).expect(403);
    const committed = await propose(
      w,
      partnerStock,
      itemIds[0],
      '5',
      w.coordinator,
      w.partner.id,
    ).expect(201);
    expect(committed.body).toMatchObject({ status: 'OWNER_ACCEPTED' });
    expect(committed.body.missionId).toEqual(expect.any(String));
    await propose(
      w,
      partnerStock,
      itemIds[0],
      '10',
      w.leadStaff,
      w.lead.id,
    ).expect(403);
    await propose(
      w,
      partnerStock,
      itemIds[0],
      '10',
      w.outsiderLead,
      w.outsider.id,
    ).expect(403);
    await propose(
      w,
      partnerStock,
      itemIds[0],
      '10',
      w.outsiderLead,
      w.lead.id,
    ).expect(403);

    // Only the stock owner's coordinators (and its org admin, 2026-12-14) decide; another organization doesn't learn the proposal exists.
    await decide(w.staff, w.partner.id, proposed.body.id).expect(403);
    await decide(w.secondCoordinator, w.second.id, proposed.body.id).expect(
      404,
    );
    await decide(w.secondCoordinator, w.partner.id, proposed.body.id).expect(
      403,
    );
    await decide(w.leadCoordinator, w.lead.id, proposed.body.id).expect(404);
    // Only the partner's own commit above (2026-12-14); nothing from the refused decisions.
    await expect(prisma.commitment.count()).resolves.toBe(1);

    await decide(w.orgAdmin, w.partner.id, proposed.body.id).expect(200);
    await decide(w.coordinator, w.partner.id, proposed.body.id).expect(409);
  });

  // 2026-12-14: an ORG_ADMIN may do whatever a LEAD_COORDINATOR of its organization may, allocation included.
  it("3b. lets the lead organization's ORG_ADMIN allocate and withdraw like its LEAD_COORDINATORs", async () => {
    const w = await world();
    const { itemIds } = await ask(w);
    const partnerStock = await stock(w.ev, w.partner.id, '50');
    const proposed = await propose(
      w,
      partnerStock,
      itemIds[0],
      '20',
      w.leadAdmin,
      w.lead.id,
    ).expect(201);
    await send(
      'post',
      `/organizations/${w.lead.id}/events/${w.ev.id}/assignments/${proposed.body.id}/withdraw`,
      w.leadAdmin,
      {},
    ).expect(200);
  });

  it("4. needs the stock to match the item's event, category and unit, and never allocates to funds", async () => {
    const w = await world();
    const monetary = (
      await prisma.resourceCategory.findUniqueOrThrow({
        where: { code: 'MONETARY' },
      })
    ).id;
    const { itemIds } = await ask(w, [
      food(),
      {
        categoryId: monetary,
        description: 'Funds for fuel',
        targetQuantity: '150',
        unit: 'TRNSK',
      },
    ]);
    const [goods, funds] = itemIds;

    const water = await stock(w.ev, w.partner.id, '50', seeded.water, 'litre');
    const kilos = await stock(w.ev, w.partner.id, '50', seeded.food, 'kg');
    const packs = await stock(w.ev, w.partner.id, '50');

    const elsewhere = await event(await person('creator2'), [
      w.lead,
      w.partner,
    ]);
    const foreign = await stock(elsewhere, w.partner.id, '50');

    await expect(
      propose(w, water, goods, '10').expect(400),
    ).resolves.toMatchObject({
      body: { message: "The stock's category does not match the item" },
    });
    await expect(
      propose(w, kilos, goods, '10').expect(400),
    ).resolves.toMatchObject({
      body: { message: "The stock's unit does not match the item" },
    });
    await expect(
      propose(w, packs, funds, '10').expect(400),
    ).resolves.toMatchObject({
      body: { message: 'Funds items are donated, not allocated stock' },
    });
    await propose(w, foreign, goods, '10').expect(400);
    await propose(w, packs, goods, '51').expect(409);
    await propose(w, packs, goods, '10').expect(201);
  });

  it('5. offers missions only to its own volunteer-enabled members, and only the offered volunteer accepts', async () => {
    const w = await world();
    const { partner } = owners(w);
    const { itemIds } = await ask(w);
    const missionId = await portion(
      w,
      partner,
      await stock(w.ev, w.partner.id, '50'),
      itemIds[0],
      '40',
    );

    await offer(w.coordinator, w.partner.id, missionId, w.staff).expect(400); // not volunteer-enabled
    await offer(w.coordinator, w.partner.id, missionId, w.vol4).expect(400); // another organization's volunteer
    await offer(w.staff, w.partner.id, missionId, w.vol1).expect(403); // STAFF can't offer
    await offer(w.secondCoordinator, w.second.id, missionId, w.vol4).expect(
      404,
    ); // not Second Org's mission

    const offered = await offer(
      w.coordinator,
      w.partner.id,
      missionId,
      w.vol1,
    ).expect(201);
    expect(offered.body).toMatchObject({
      status: 'CREATED',
      viewer: { canOffer: true },
    });
    await offer(w.coordinator, w.partner.id, missionId, w.vol1).expect(409);
    const id = offerId(offered.body, w.vol1);

    await send('post', `/volunteer-assignments/${id}/accept`, w.vol2).expect(
      404,
    );
    await send(
      'post',
      `/volunteer-assignments/${id}/accept`,
      w.coordinator,
    ).expect(404);
    const accepted = await send(
      'post',
      `/volunteer-assignments/${id}/accept`,
      w.vol1,
    ).expect(200);
    expect(accepted.body).toMatchObject({ status: 'ACCEPTED' });
    await send('post', `/volunteer-assignments/${id}/accept`, w.vol1).expect(
      409,
    );

    const mission = await send('get', `/missions/${missionId}`, w.vol1).expect(
      200,
    );
    expect(mission.body).toMatchObject({
      status: 'IN_PROGRESS',
      viewer: { canComplete: true, myOffer: { id, status: 'ACCEPTED' } },
    });
    const mine = await send(
      'get',
      '/volunteer-assignments/mine',
      w.vol1,
    ).expect(200);
    expect(mine.body.total).toBe(1);
  });

  it('6. completes with an accepted volunteer, in progress, with 1–5 photos, exactly once', async () => {
    const w = await world();
    const { partner } = owners(w);
    const { requestId, itemIds } = await ask(w);
    const missionId = await portion(
      w,
      partner,
      await stock(w.ev, w.partner.id, '50'),
      itemIds[0],
      '40',
    );

    const offered = await offer(
      w.coordinator,
      w.partner.id,
      missionId,
      w.vol1,
    ).expect(201);
    await complete(missionId, w.vol1).expect(409); // CREATED: nobody has accepted yet
    await send(
      'post',
      `/volunteer-assignments/${offerId(offered.body, w.vol1)}/accept`,
      w.vol1,
    ).expect(200);

    await complete(missionId, w.coordinator).expect(403);
    await complete(missionId, w.vol1, 0).expect(400);
    await complete(missionId, w.vol1, 6).expect(400);

    const done = await complete(missionId, w.vol1, 2).expect(200);
    expect(done.body).toMatchObject({
      status: 'COMPLETED',
      commitment: { status: 'COMPLETED' },
      completion: {
        claimedQuantity: '40',
        photoCount: 2,
        label: 'contributor-submitted',
      },
      viewer: { canComplete: false, canCancel: false },
    });
    await complete(missionId, w.vol1, 1).expect(409);

    expect((await itemOf(w, requestId)).progress).toEqual({
      completedQuantity: '40',
      committedQuantity: '0',
      pendingQuantity: '0',
      availableQuantity: '60',
    });
    await expect(prisma.completionDeclaration.count()).resolves.toBe(1);
    await expect(prisma.proofArtifact.count()).resolves.toBe(2);
    await expect(
      prisma.activityLog.count({ where: { action: 'MISSION_COMPLETED' } }),
    ).resolves.toBe(1);
  });

  it('7. cancels once, returning the stock and the need; a cancellation after completion is refused', async () => {
    const w = await world();
    const { partner } = owners(w);
    const { requestId, itemIds } = await ask(w);
    const partnerStock = await stock(w.ev, w.partner.id, '100');

    const first = await portion(w, partner, partnerStock, itemIds[0], '40');
    await expect(remaining(partnerStock)).resolves.toBe('60');
    await cancel(first, w.staff).expect(403); // a member of the contributor, but not a coordinator
    await cancel(first, w.outsiderLead).expect(404);

    const cancelled = await cancel(first, w.member).expect(200);
    expect(cancelled.body).toMatchObject({
      status: 'CANCELLED',
      commitment: {
        status: 'CANCELLED',
        cancellationReason: expect.any(String),
      },
    });
    await cancel(first, w.leadCoordinator).expect(409);
    await expect(remaining(partnerStock)).resolves.toBe('100');
    expect((await itemOf(w, requestId)).progress).toEqual({
      completedQuantity: '0',
      committedQuantity: '0',
      pendingQuantity: '0',
      availableQuantity: '100',
    });
    // The accepted allocation says its mission was cancelled (2026-12-14), so boards leave it out.
    const accepted = await send(
      'get',
      `/organizations/${w.lead.id}/events/${w.ev.id}/assignments?status=OWNER_ACCEPTED&limit=100`,
      w.leadCoordinator,
    ).expect(200);
    expect(
      accepted.body.items.find(
        (a: { missionId: string | null }) => a.missionId === first,
      ),
    ).toMatchObject({ missionStatus: 'CANCELLED' });

    // Racing: whichever of completion and cancellation commits first, the other is refused, and the
    // stock is returned only if the cancellation won.
    const raced = await portion(w, partner, partnerStock, itemIds[0], '30');
    await staffed(partner, raced, w.vol1);
    const [completion, cancellation] = await Promise.all([
      complete(raced, w.vol1),
      cancel(raced, w.coordinator),
    ]);
    expect(
      [completion.status, cancellation.status].sort((x, y) => x - y),
    ).toEqual([200, 409]);
    const commitment = await prisma.commitment.findFirstOrThrow({
      where: { mission: { id: raced } },
    });
    if (completion.status === 200) {
      expect(cancellation.body.message).toBe(
        'This portion was already completed',
      );
      expect(commitment.status).toBe('COMPLETED');
      await expect(remaining(partnerStock)).resolves.toBe('70');
    } else {
      expect(commitment.status).toBe('CANCELLED');
      await expect(remaining(partnerStock)).resolves.toBe('100');
      await expect(prisma.completionDeclaration.count()).resolves.toBe(0);
    }

    // And in order: once completed, a cancellation is refused as completed.
    const last = await portion(w, partner, partnerStock, itemIds[0], '10');
    await staffed(partner, last, w.vol2);
    await complete(last, w.vol2).expect(200);
    await expect(
      cancel(last, w.leadCoordinator).expect(409),
    ).resolves.toMatchObject({
      body: { message: 'This portion was already completed' },
    });
  });

  it('8. streams proof photos only to the allowed viewers; the public sees a labelled count', async () => {
    const w = await world();
    const { partner } = owners(w);
    const { requestId, itemIds } = await ask(w);
    const missionId = await portion(
      w,
      partner,
      await stock(w.ev, w.partner.id, '50'),
      itemIds[0],
      '40',
    );
    await staffed(partner, missionId, w.vol1);
    await complete(missionId, w.vol1, 2).expect(200);
    await bootstrapAdmin(app).expect(201);
    const systemAdmin = await login(app, testAdmin);

    const asMember = await send(
      'get',
      `/missions/${missionId}`,
      w.member,
    ).expect(200);
    expect(asMember.body.viewer.canSeePhotos).toBe(true);
    expect(asMember.body.completion.photos).toHaveLength(2);
    const [proof] = asMember.body.completion.photos as {
      id: string;
      url: string;
    }[];
    expect(proof.url).toBe(`/api/v1/missions/${missionId}/proofs/${proof.id}`);

    const proofPath = `/missions/${missionId}/proofs/${proof.id}`;
    for (const allowed of [w.member, w.vol1, w.staff, systemAdmin]) {
      const res = await send('get', proofPath, allowed).expect(200);
      expect(res.headers['content-type']).toBe('image/webp');
      expect(res.headers['cache-control']).toBe('private, no-store');
    }

    // The lead organization sees the mission and that proof exists, not the photos; outsiders see nothing.
    const asLead = await send(
      'get',
      `/missions/${missionId}`,
      w.leadCoordinator,
    ).expect(200);
    expect(asLead.body).toMatchObject({
      viewer: { canSeePhotos: false },
      completion: { photoCount: 2, photos: [] },
    });
    await send('get', proofPath, w.leadCoordinator).expect(404);
    await send('get', `/missions/${missionId}`, w.outsiderLead).expect(404);
    await send('get', proofPath, w.outsiderLead).expect(404);
    await send('get', proofPath, w.vol4).expect(404); // a volunteer of another organization
    await request(app.getHttpServer()).get(`${API}${proofPath}`).expect(401);

    const publicView = await request(app.getHttpServer())
      .get(`${API}/public/events/${w.ev.id}`)
      .expect(200);
    const publicItem = publicView.body.requests.find(
      (r: { id: string }) => r.id === requestId,
    ).items[0];
    expect(publicItem.proof).toEqual({
      completedPortions: 1,
      photoCount: 2,
      label: 'contributor-submitted',
    });
    expect(JSON.stringify(publicView.body)).not.toContain(proof.id);
  });

  it('9. caps a person portion at its head count even when volunteers accept at once; transport is uncapped', async () => {
    const w = await world();
    const { partner } = owners(w);
    const service = (categoryId: string, unit: string, target: string) => ({
      categoryId,
      description: `${unit} help`,
      targetQuantity: target,
      unit,
    });
    const { itemIds } = await ask(w, [
      service(cleanup, 'person', '2'),
      service(transport, 'truck', '1'),
    ]);

    const people = await portion(
      w,
      partner,
      await stock(w.ev, w.partner.id, '5', cleanup, 'person'),
      itemIds[0],
      '2',
    );
    const volunteers = [w.vol1, w.vol2, w.vol3];
    let mission = (
      await send('get', `/missions/${people}`, w.coordinator).expect(200)
    ).body;
    expect(mission.volunteerCap).toBe(2);
    for (const v of volunteers)
      mission = (
        await offer(w.coordinator, w.partner.id, people, v).expect(201)
      ).body;

    const answers = await Promise.all(
      volunteers.map((v) =>
        send('post', `/volunteer-assignments/${offerId(mission, v)}/accept`, v),
      ),
    );
    expect(answers.map((r) => r.status).sort((x, y) => x - y)).toEqual([
      200, 200, 409,
    ]);
    await expect(
      prisma.volunteerAssignment.count({
        where: { missionId: people, status: 'ACCEPTED' },
      }),
    ).resolves.toBe(2);

    const trucks = await portion(
      w,
      partner,
      await stock(w.ev, w.partner.id, '3', transport, 'truck'),
      itemIds[1],
      '1',
    );
    let truckMission = (
      await send('get', `/missions/${trucks}`, w.coordinator).expect(200)
    ).body;
    expect(truckMission.volunteerCap).toBeNull();
    for (const v of volunteers)
      truckMission = (
        await offer(w.coordinator, w.partner.id, trucks, v).expect(201)
      ).body;
    const drivers = await Promise.all(
      volunteers.map((v) =>
        send(
          'post',
          `/volunteer-assignments/${offerId(truckMission, v)}/accept`,
          v,
        ),
      ),
    );
    expect(drivers.map((r) => r.status)).toEqual([200, 200, 200]);
  });
});
