import type { INestApplication } from '@nestjs/common';
import sharp from 'sharp';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AnchorService } from '../src/features/audit/anchor/anchor.service.js';
import { ChainService } from '../src/features/chain/chain.service.js';
import { CHAIN_DRIVER } from '../src/features/chain/chain.types.js';
import { ReportService } from '../src/features/report/report.service.js';
import { WalletService } from '../src/features/wallet/wallet.service.js';
import type { MembershipRole } from '../src/generated/prisma/enums.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { API, ORIGIN, bootstrapAdmin, createTestApp, login, register, resetDatabase, seeded, testAdmin } from './e2e/helpers.js';
import type { FakeChainDriver } from './e2e/fake-chain.driver.js';

type Session = { cookie: string; csrfToken: string };
type Person = Session & { accountId: string; email: string };
type Member = Person & { membershipId: string };

// S8 reports R1–R4 and T1–T3 over one scenario: a member asks for 100 food packs and 150 TRNSK; Partner Org
// delivers 40 packs through a volunteer; a donor gives 60 TRNSK.
describe('Reports (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let chain: FakeChainDriver;
  let chainService: ChainService;
  let wallets: WalletService;
  let reports: ReportService;
  let photo: Buffer;

  beforeAll(async () => {
    app = await createTestApp();
    prisma = app.get(PrismaService);
    chain = app.get<FakeChainDriver>(CHAIN_DRIVER);
    chainService = app.get(ChainService);
    wallets = app.get(WalletService);
    reports = app.get(ReportService);
    photo = await sharp({ create: { width: 64, height: 48, channels: 3, background: '#5c6f7a' } }).jpeg().toBuffer();
  });

  beforeEach(async () => {
    await resetDatabase(app);
    chain.reset();
    reports.clearPublicCache();
  });

  afterAll(async () => {
    await app.close();
  });

  async function person(name: string): Promise<Person> {
    const email = `${name}@example.com`;
    const created = await register(app, { email, displayName: name }).expect(201);
    return { accountId: created.body.id as string, email, ...(await login(app, { email })) };
  }

  const send = (path: string, { cookie, csrfToken }: Session, body: object = {}) =>
    request(app.getHttpServer()).post(`${API}${path}`).set('Cookie', cookie).set('Origin', ORIGIN).set('X-CSRF-Token', csrfToken).send(body);
  const get = (path: string, who?: Session) => {
    const req = request(app.getHttpServer()).get(`${API}${path}`);
    return who ? req.set('Cookie', who.cookie) : req;
  };

  async function organization(name: string, members: [Person, MembershipRole, { volunteer?: boolean }?][], status: 'VERIFIED' | 'PENDING' = 'VERIFIED') {
    const org = await prisma.organization.create({
      data: { applicantId: members[0][0].accountId, name, type: 'NGO', verificationStatus: status, reviewedAt: new Date(), wallet: { create: wallets.toStoredWallet(wallets.generateWallet()) } },
    });
    const people: Member[] = [];
    for (const [who, role, options] of members) {
      const m = await prisma.organizationMembership.create({ data: { organizationId: org.id, accountId: who.accountId, role, volunteerEnabled: options?.volunteer ?? false } });
      people.push({ ...who, membershipId: m.id });
    }
    return { id: org.id, people };
  }

  async function world() {
    const creator = await person('creator');
    const member = await person('member');
    const donor = await person('donor');
    const lead = await organization('Lead Org', [[await person('leadadmin'), 'ORG_ADMIN'], [await person('lead'), 'LEAD_COORDINATOR']]);
    const partner = await organization('Partner Org', [[await person('partneradmin'), 'ORG_ADMIN'], [await person('coordinator'), 'COORDINATOR'], [await person('vol'), 'STAFF', { volunteer: true }]]);
    const [leadAdmin, leadCoordinator] = lead.people;
    const [partnerAdmin, coordinator, volunteer] = partner.people;

    const event = await prisma.event.create({ data: { createdById: creator.accountId, title: 'Simulated flood relief', status: 'ACTIVE' } });
    await prisma.eventParticipation.create({ data: { eventId: event.id, organizationId: lead.id, invitedById: creator.accountId, role: 'LEAD', status: 'ACTIVE', acceptedAt: new Date() } });
    const participation = await prisma.eventParticipation.create({ data: { eventId: event.id, organizationId: partner.id, invitedById: creator.accountId, role: 'PARTICIPANT', status: 'ACTIVE', acceptedAt: new Date() } });
    const inventory = await prisma.organizationInventory.create({
      data: { organizationId: partner.id, categoryId: seeded.food, locationId: seeded.bukitJalil, name: 'Food packs', unit: 'pack', availableQuantity: '5', lowStockThreshold: '10' },
    });
    const stock = await prisma.eventStockContribution.create({ data: { participationId: participation.id, inventoryId: inventory.id, contributedQuantity: '50', remainingQuantity: '50' } });

    const monetary = (await prisma.resourceCategory.findUniqueOrThrow({ where: { code: 'MONETARY' } })).id;
    const created = await send(`/events/${event.id}/requests`, member, {
      title: 'Food for evacuees', description: 'Synthetic request.', locationId: seeded.bukitJalil,
      items: [
        { categoryId: seeded.food, description: 'Family food packs', targetQuantity: '100', unit: 'pack' },
        { categoryId: monetary, description: 'Funds for cooking fuel', targetQuantity: '150', unit: 'TRNSK' },
      ],
    }).expect(201);
    const [foodItem, fundsItem] = created.body.items as { id: string }[];

    const proposed = await send(`/organizations/${lead.id}/events/${event.id}/assignments`, leadCoordinator, { stockContributionId: stock.id, itemId: foodItem.id, quantity: '40' }).expect(201);
    const missionId = (await send(`/organizations/${partner.id}/event-assignments/${proposed.body.id}/accept`, coordinator).expect(200)).body.missionId as string;
    const offered = await send(`/organizations/${partner.id}/missions/${missionId}/volunteers`, coordinator, { membershipId: volunteer.membershipId }).expect(201);
    const offerId = (offered.body.volunteers as { id: string; membershipId: string }[]).find((v) => v.membershipId === volunteer.membershipId)!.id;
    await send(`/volunteer-assignments/${offerId}/accept`, volunteer).expect(200);
    await request(app.getHttpServer()).post(`${API}/missions/${missionId}/completion`).set('Cookie', volunteer.cookie).set('Origin', ORIGIN).set('X-CSRF-Token', volunteer.csrfToken)
      .attach('photos', photo, { filename: 'proof.jpg', contentType: 'image/jpeg' }).expect(200);

    chain.fund((await wallets.findByAccountId(donor.accountId))!.address, chainService.toUnits('200'));
    const donation = await send(`/requests/${created.body.id}/items/${fundsItem.id}/donations`, donor, { amount: '60' }).expect(201);

    return { event, member, donor, lead, partner, leadAdmin, leadCoordinator, partnerAdmin, coordinator, volunteer, inventory, requestId: created.body.id as string, foodItem, fundsItem, donationId: donation.body.id as string };
  }

  it('R1: the lead sees needs, shortages, proposals, missions and each organization’s stock; others are refused', async () => {
    const w = await world();
    const path = `/organizations/${w.lead.id}/events/${w.event.id}/report`;
    const report = (await get(path, w.leadCoordinator).expect(200)).body;

    expect(report.event).toMatchObject({ id: w.event.id, lead: { name: 'Lead Org' } });
    expect(report.requests).toEqual({ OPEN: 1, TARGET_MET: 0 });
    expect(report.needs).toEqual([{ category: { code: 'FOOD', name: expect.any(String) }, unit: 'pack', requested: '100', committed: '0', completed: '40', stillNeeded: '60' }]);
    expect(report.funds).toEqual({ target: '150', donated: '60', donations: 1 });
    expect(report.shortages.map((s: { itemId: string; stillNeeded: string }) => [s.itemId, s.stillNeeded])).toEqual([[w.foodItem.id, '60'], [w.fundsItem.id, '90']]);
    expect(report.proposals).toMatchObject({ OWNER_ACCEPTED: 1, PROPOSED: 0 });
    expect(report.missions).toMatchObject({ COMPLETED: 1 });
    expect(report.volunteers).toEqual({ offered: 1, accepted: 1 });
    expect(report.organizations.find((o: { organization: { name: string } }) => o.organization.name === 'Partner Org').stock).toEqual([
      { category: expect.objectContaining({ code: 'FOOD' }), unit: 'pack', declared: '50', allocated: '40', delivered: '40', left: '10' },
    ]);
    expect(report.timing.medianHoursToFirstCompletion).toEqual(expect.any(Number));

    await get(path, w.leadAdmin).expect(200);
    await get(`/organizations/${w.partner.id}/events/${w.event.id}/report`, w.partnerAdmin).expect(403); // not the lead
    await get(path, w.member).expect(403);
    await bootstrapAdmin(app).expect(201);
    await get(`/admin/events/${w.event.id}/report`, await login(app, testAdmin)).expect(200);
    await get(`/admin/events/${w.event.id}/report`, w.leadCoordinator).expect(403);
  });

  it('R2 and R3: the organization’s contribution across events, and its inventory with alerts and movement', async () => {
    const w = await world();
    const contribution = (await get(`/organizations/${w.partner.id}/reports/contribution`, w.partnerAdmin).expect(200)).body;
    expect(contribution.totals).toEqual({ events: 1, missionsCompleted: 1, volunteersDeployed: 1, proposalsAnswered: 1 });
    expect(contribution.events[0]).toMatchObject({ event: { id: w.event.id }, role: 'PARTICIPANT', volunteersDeployed: 1, proposals: { OWNER_ACCEPTED: 1 } });
    await get(`/organizations/${w.partner.id}/reports/contribution`, w.coordinator).expect(403);

    // Every active member may read the inventory report.
    const inventory = (await get(`/organizations/${w.partner.id}/reports/inventory`, w.volunteer).expect(200)).body;
    expect(inventory.totals).toEqual({ rows: 1, belowAlertLevel: 1, places: 1 });
    expect(inventory.belowAlertLevel).toEqual([{ inventoryId: w.inventory.id, name: 'Food packs', place: expect.any(String), unit: 'pack', available: '5', lowStockThreshold: '10' }]);
    expect(inventory.movement[0]).toMatchObject({ available: '5', declaredToEvents: '50', inEventContributions: '10', deliveredThroughMissions: '40' });
    await get(`/organizations/${w.partner.id}/reports/inventory`, w.member).expect(403);
  });

  it('R4: each wallet’s statement shows its own donations, with totals of what moved', async () => {
    const w = await world();
    const given = (await get('/wallets/me/statement', w.donor).expect(200)).body;
    expect(given.totals.DONATION_GIVEN).toEqual({ count: 1, tokenAmount: '60' });
    expect(given.wallet.balance).toEqual({ trnsk: '140', eth: '0' });
    expect(given.entries[0]).toMatchObject({ kind: 'DONATION_GIVEN', direction: 'OUT', tokenAmount: '60', status: 'CONFIRMED', donation: { requestId: w.requestId } });

    const received = (await get('/wallets/me/statement', w.member).expect(200)).body;
    expect(received.totals.DONATION_RECEIVED).toEqual({ count: 1, tokenAmount: '60' });
    expect(received.entries.map((e: { kind: string }) => e.kind)).toEqual(['DONATION_RECEIVED']);

    await get(`/organizations/${w.partner.id}/wallet/statement`, w.partnerAdmin).expect(200);
    await get(`/organizations/${w.partner.id}/wallet/statement`, w.coordinator).expect(403);
  });

  it('T1: the public event report totals money and aid, names organizations, hides members and counts anchored records', async () => {
    const w = await world();
    const report = (await get(`/public/events/${w.event.id}/report`).expect(200)).body;

    expect(report.money).toEqual({ donated: '60', donations: 1, fundsTarget: '150', covered: 0.4, toOrganizations: [], toMembers: { donated: '60', recipients: 'FEWER_THAN_3' } });
    expect(report.aid).toMatchObject({
      byCategory: [{ category: expect.objectContaining({ code: 'FOOD' }), unit: 'pack', requested: '100', delivered: '40' }],
      itemsMet: 0, items: 2, missionsCompleted: 1, proofPhotos: 1, memberRequests: 'FEWER_THAN_3', volunteers: 'FEWER_THAN_3',
    });
    expect(report.organizations.map((o: { organization: { name: string }; proposalsAccepted: number }) => [o.organization.name, o.proposalsAccepted])).toEqual([['Lead Org', 0], ['Partner Org', 1]]);
    // The accepted proposal, the completed mission and the confirmed donation, none anchored yet.
    expect(report.integrity).toEqual({ publicRecords: 3, anchored: 0, latestAnchor: null });

    const text = JSON.stringify(report);
    for (const id of [w.member.accountId, w.donor.accountId, w.volunteer.accountId, 'member@example.com']) expect(text).not.toContain(id);

    // Once anchored (and the minute's cache is over), the records count as anchored.
    const anchors = app.get(AnchorService);
    await anchors.tick(new Date(Date.now() + 2 * 60_000));
    await anchors.tick(new Date(Date.now() + 3 * 60_000));
    reports.clearPublicCache();
    const later = (await get(`/public/events/${w.event.id}/report`).expect(200)).body;
    expect(later.integrity).toMatchObject({ publicRecords: 3, anchored: 3, latestAnchor: { batchNumber: 0 } });

    const waiting = await prisma.event.create({ data: { createdById: w.member.accountId, title: 'Waiting for a lead' } });
    await get(`/public/events/${waiting.id}/report`).expect(404);
  });

  it('Leaderboard: completed deliveries, volunteering and confirmed donations ranked by points, with filters', async () => {
    const w = await world();
    const board = (await get('/public/leaderboard').expect(200)).body;
    // Donor 60 USDC = 60 points; Partner Org one delivery = 10; the volunteer one mission = 5.
    expect(board.items.map((e: { name: string; kind: string; points: number; rank: number }) => [e.rank, e.kind, e.name, e.points])).toEqual([
      [1, 'PERSON', 'donor', 60],
      [2, 'ORGANIZATION', 'Partner Org', 10],
      [3, 'PERSON', 'vol', 5],
    ]);
    expect(board.items[0]).toMatchObject({ donated: '60', contributions: 1, recent: [{ type: 'DONATION', tokenAmount: '60', requestTitle: 'Food for evacuees' }] });
    expect(board.items[1]).toMatchObject({ deliveries: 1, categories: [{ code: 'FOOD', count: 1 }], recent: [{ type: 'DELIVERY', eventTitle: 'Simulated flood relief' }] });
    expect(board.totals).toEqual({ points: 75, deliveries: 1, volunteerMissions: 1, donated: '60' });
    expect(board.participants).toBe(3);

    const orgs = (await get('/public/leaderboard?scope=organizations').expect(200)).body;
    expect(orgs.items.map((e: { name: string }) => e.name)).toEqual(['Partner Org']);
    const food = (await get('/public/leaderboard?category=FOOD&scope=people').expect(200)).body;
    expect(food.items.map((e: { name: string }) => e.name)).toEqual(['vol']);
    const byMissions = (await get('/public/leaderboard?sort=missions&kind=all').expect(200)).body;
    expect(byMissions.items.slice(0, 2).map((e: { rank: number }) => e.rank)).toEqual([1, 1]); // a tie shares the rank
    expect((await get(`/public/leaderboard?eventId=${w.event.id}&kind=donations`).expect(200)).body.items).toHaveLength(1);
    await get('/public/leaderboard?scope=everyone').expect(400);

    // People's pictures only on the signed-in route.
    await prisma.account.update({ where: { id: w.donor.accountId }, data: { avatarKey: 'avatars/donor.webp' } });
    expect((await get('/public/leaderboard').expect(200)).body.items[0].pictureUrl).toBeNull();
    expect((await get('/leaderboard', w.member).expect(200)).body.items[0].pictureUrl).toContain('avatars/donor.webp');
    await get('/leaderboard').expect(401);
  });

  it('T2: a verified organization’s public profile; an unverified one is not found', async () => {
    const w = await world();
    const profile = (await get(`/public/organizations/${w.partner.id}/profile`).expect(200)).body;
    expect(profile.organization).toMatchObject({ id: w.partner.id, name: 'Partner Org', type: 'NGO', verifiedAt: expect.any(String) });
    expect(profile.events).toEqual([{ id: w.event.id, title: 'Simulated flood relief', status: 'ACTIVE', role: 'PARTICIPANT' }]);
    expect(profile.totals).toMatchObject({ eventsLed: 0, eventsJoined: 1, missionsCompleted: 1, missionsCancelled: 0, cancellationRate: 0 });
    expect(profile.stock).toEqual([{ category: expect.objectContaining({ code: 'FOOD' }), unit: 'pack', declared: '50', delivered: '40' }]);
    expect(profile.funds).toMatchObject({ walletAddress: expect.stringMatching(/^0x/), donationsReceived: '0', donations: 0, cashedOut: '0', heldOnChain: '0' });
    expect(profile.lastActivityAt).toEqual(expect.any(String));

    const pending = await organization('Pending Org', [[await person('applicant'), 'ORG_ADMIN']], 'PENDING');
    await get(`/public/organizations/${pending.id}/profile`).expect(404);
  });

  it('T3: the public ledger lists public records with their context and counts every kind, private ones as numbers only', async () => {
    const w = await world();
    const ledger = (await get('/public/ledger').expect(200)).body;
    expect(ledger.total).toBe(3);
    expect(ledger.items.map((i: { action: string }) => i.action)).toEqual(['DONATION_CONFIRMED', 'MISSION_COMPLETED', 'ASSIGNMENT_ACCEPTED']);
    expect(ledger.items[0]).toMatchObject({ event: { id: w.event.id }, request: { id: w.requestId }, tokenAmount: '60', organization: null, anchor: null });
    expect(ledger.items[1]).toMatchObject({ itemDescription: 'Family food packs', organization: { name: 'Partner Org' }, quantity: { value: '40', unit: 'pack' } });
    expect(ledger.counts).toEqual(expect.arrayContaining([{ action: 'ACCOUNT_REGISTERED', count: expect.any(Number), public: false }, { action: 'MISSION_COMPLETED', count: 1, public: true }]));

    const only = (await get('/public/ledger?action=MISSION_COMPLETED').expect(200)).body;
    expect(only.items.map((i: { action: string }) => i.action)).toEqual(['MISSION_COMPLETED']);
    for (const id of [w.member.accountId, w.donor.accountId, w.volunteer.accountId]) expect(JSON.stringify(ledger)).not.toContain(id);

    // One organization's records: the partner's stock was accepted and its mission completed; the donation went to a member.
    const partner = (await get(`/public/ledger?organizationId=${w.partner.id}`).expect(200)).body;
    expect(partner.items.map((i: { action: string }) => i.action)).toEqual(['MISSION_COMPLETED', 'ASSIGNMENT_ACCEPTED']);
    expect(partner.total).toBe(2);
    expect((await get(`/public/ledger?organizationId=${w.lead.id}`).expect(200)).body.items).toEqual([]);

    // One event's records (2026-12-14, for its transparency report), alone or with an organization.
    const inEvent = (await get(`/public/ledger?eventId=${w.event.id}`).expect(200)).body;
    expect(inEvent.total).toBe(3);
    const other = await prisma.event.create({ data: { createdById: w.member.accountId, title: 'Another event', status: 'ACTIVE' } });
    expect((await get(`/public/ledger?eventId=${other.id}`).expect(200)).body).toMatchObject({ items: [], total: 0 });
    const both = (await get(`/public/ledger?eventId=${w.event.id}&organizationId=${w.partner.id}`).expect(200)).body;
    expect(both.total).toBe(2);
  });
});
