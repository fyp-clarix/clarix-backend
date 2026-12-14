import type { INestApplication } from '@nestjs/common';
import sharp from 'sharp';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { ChainService } from '../src/features/chain/chain.service.js';
import { CHAIN_DRIVER } from '../src/features/chain/chain.types.js';
import { ProviderOrderService } from '../src/features/payment/provider-order/provider-order.service.js';
import { TRANSAK_CLIENT } from '../src/features/payment/transak/transak.types.js';
import { SystemHealthService } from '../src/features/system-health/system-health.service.js';
import { WalletService } from '../src/features/wallet/wallet.service.js';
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
import type { FakeChainDriver } from './e2e/fake-chain.driver.js';
import type { FakeTransakClient } from './e2e/fake-transak.client.js';

type Session = { cookie: string; csrfToken: string };
type Person = Session & { accountId: string; email: string };
type Member = Person & { membershipId: string };

// S8: each action's notifications reach the roles the scope names (decisions.md, 2026-11-30), and never the actor.
describe('Notification flows (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let chain: FakeChainDriver;
  let transak: FakeTransakClient;
  let chainService: ChainService;
  let wallets: WalletService;
  let photo: Buffer;

  beforeAll(async () => {
    app = await createTestApp();
    prisma = app.get(PrismaService);
    chain = app.get<FakeChainDriver>(CHAIN_DRIVER);
    transak = app.get<FakeTransakClient>(TRANSAK_CLIENT);
    chainService = app.get(ChainService);
    wallets = app.get(WalletService);
    photo = await sharp({
      create: { width: 64, height: 48, channels: 3, background: '#5c6f7a' },
    })
      .jpeg()
      .toBuffer();
  });

  beforeEach(async () => {
    await resetDatabase(app);
    chain.reset();
    transak.reset();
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
      email,
      ...(await login(app, { email })),
    };
  }

  async function admin(): Promise<Person> {
    const created = await bootstrapAdmin(app).expect(201);
    return {
      accountId: created.body.id as string,
      email: testAdmin.email,
      ...(await login(app, testAdmin)),
    };
  }

  const send = (
    method: 'post' | 'patch',
    path: string,
    { cookie, csrfToken }: Session,
    body: object = {},
  ) =>
    request(app.getHttpServer())
      [method](`${API}${path}`)
      .set('Cookie', cookie)
      .set('Origin', ORIGIN)
      .set('X-CSRF-Token', csrfToken)
      .send(body);

  const notices = (who: { accountId: string }) =>
    prisma.notification.findMany({
      where: { recipientId: who.accountId },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
  const types = async (who: { accountId: string }) =>
    (await notices(who)).map((n) => n.type);
  const clear = () => prisma.notification.deleteMany();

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
        wallet: { create: wallets.toStoredWallet(wallets.generateWallet()) },
      },
      select: { id: true, wallet: { select: { address: true } } },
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
    return { id: org.id, wallet: org.wallet!, people };
  }

  it('organization review, membership changes and reactivation reach the applicant, the member and the other admins', async () => {
    const sysAdmin = await admin();
    const applicant = await person('applicant');
    const refused = await person('refused');

    const applied = await send('post', '/organizations', applicant, {
      name: 'Relief Org',
      type: 'NGO',
      verificationEvidenceRef: 'Synthetic ROS PPM-001',
    }).expect(201);
    const other = await send('post', '/organizations', refused, {
      name: 'Refused Org',
      type: 'NGO',
      verificationEvidenceRef: 'Synthetic ROS PPM-002',
    }).expect(201);
    expect(await types(sysAdmin)).toEqual([
      'ORGANIZATION_APPLIED',
      'ORGANIZATION_APPLIED',
    ]);
    expect((await notices(sysAdmin))[0].params).toEqual({
      organizationName: 'Relief Org',
    });

    await send(
      'post',
      `/admin/organizations/${applied.body.id}/approve`,
      sysAdmin,
      { reason: 'Registration reference checked' },
    ).expect(204);
    await send(
      'post',
      `/admin/organizations/${other.body.id}/reject`,
      sysAdmin,
      { reason: 'Registration reference not found' },
    ).expect(204);
    expect(await types(applicant)).toEqual(['ORGANIZATION_APPROVED']);
    expect(await types(refused)).toEqual(['ORGANIZATION_REJECTED']);
    // The reviewer's reason is free text: never in a notification.
    expect(JSON.stringify(await prisma.notification.findMany())).not.toContain(
      'Registration reference',
    );

    // A second admin, then a member: the member hears of their own changes, the other admin of every change.
    const orgId = applied.body.id as string;
    const secondAdmin = await person('second');
    const newcomer = await person('newcomer');
    await send('post', `/organizations/${orgId}/members`, applicant, {
      email: secondAdmin.email,
      role: 'ORG_ADMIN',
    }).expect(201);
    await clear();
    const added = await send(
      'post',
      `/organizations/${orgId}/members`,
      applicant,
      { email: newcomer.email, role: 'STAFF' },
    ).expect(201);
    await send(
      'patch',
      `/organizations/${orgId}/members/${added.body.id}`,
      applicant,
      { role: 'COORDINATOR', volunteerEnabled: true },
    ).expect(200);
    await send(
      'post',
      `/organizations/${orgId}/members/${added.body.id}/deactivate`,
      applicant,
    ).expect(204);

    expect(await types(newcomer)).toEqual([
      'MEMBERSHIP_ADDED',
      'MEMBERSHIP_ROLE_CHANGED',
      'VOLUNTEER_STATUS_CHANGED',
      'MEMBERSHIP_DEACTIVATED',
    ]);
    expect((await notices(newcomer)).map((n) => n.params)).toEqual([
      { organizationName: 'Relief Org', role: 'STAFF' },
      { organizationName: 'Relief Org', role: 'COORDINATOR' },
      { organizationName: 'Relief Org', volunteerEnabled: true },
      { organizationName: 'Relief Org' },
    ]);
    expect(
      (await notices(secondAdmin)).map(
        (n) => (n.params as { change: string }).change,
      ),
    ).toEqual(['ADDED', 'ROLE_CHANGED', 'VOLUNTEER_CHANGED', 'DEACTIVATED']);
    expect(await types(applicant)).toEqual([]);

    // Reactivation reaches the account; a suspension isn't notified, since the account can't sign in.
    await send(
      'post',
      `/admin/accounts/${refused.accountId}/suspend`,
      sysAdmin,
    ).expect(204);
    await send(
      'post',
      `/admin/accounts/${refused.accountId}/reactivate`,
      sysAdmin,
    ).expect(204);
    expect(await types(refused)).toEqual(['ACCOUNT_REACTIVATED']);
  });

  it('invitations, joining, declared stock, low stock and a declined lead reach the right organizations and the admin', async () => {
    const sysAdmin = await admin();
    const leadAdmin = await person('leadadmin');
    const leadCoordinator = await person('leadcoordinator');
    const partnerAdmin = await person('partneradmin');
    const partnerCoordinator = await person('partnercoordinator');
    const partnerStaff = await person('partnerstaff');
    const lead = await organization('Lead Org', [
      [leadAdmin, 'ORG_ADMIN'],
      [leadCoordinator, 'LEAD_COORDINATOR'],
    ]);
    const partner = await organization('Partner Org', [
      [partnerAdmin, 'ORG_ADMIN'],
      [partnerCoordinator, 'COORDINATOR'],
      [partnerStaff, 'STAFF'],
    ]);
    const rice = await prisma.organizationInventory.create({
      data: {
        organizationId: partner.id,
        categoryId: seeded.food,
        locationId: seeded.bukitJalil,
        name: 'Rice',
        unit: 'kg',
        availableQuantity: '100',
        lowStockThreshold: '30',
      },
    });

    const event = await send('post', '/admin/events', sysAdmin, {
      title: 'Simulated flood relief',
    }).expect(201);
    const leadInvite = await send(
      'post',
      `/admin/events/${event.body.id}/lead-invitation`,
      sysAdmin,
      { organizationId: lead.id },
    ).expect(201);
    expect(await types(leadAdmin)).toEqual(['EVENT_INVITATION_SENT']);
    expect((await notices(leadCoordinator))[0]).toMatchObject({
      kind: 'ACTION',
      subjectId: leadInvite.body.id,
      params: { eventTitle: 'Simulated flood relief', role: 'LEAD' },
    });

    await send(
      'post',
      `/organizations/${lead.id}/participations/${leadInvite.body.id}/accept`,
      leadCoordinator,
      { contributions: [] },
    ).expect(200);
    expect(await types(sysAdmin)).toEqual(['EVENT_ACTIVATED']);

    const invite = await send(
      'post',
      `/events/${event.body.id}/participants`,
      leadCoordinator,
      { organizationId: partner.id },
    ).expect(201);
    expect(await types(partnerAdmin)).toEqual(['EVENT_INVITATION_SENT']);
    expect(await types(partnerCoordinator)).toEqual([]);

    // Joining with 80 kg of rice leaves 20, under the 30 kg alert level.
    await clear();
    await send(
      'post',
      `/organizations/${partner.id}/participations/${invite.body.id}/accept`,
      partnerAdmin,
      { contributions: [{ inventoryId: rice.id, quantity: '80' }] },
    ).expect(200);
    expect(await types(leadCoordinator)).toEqual([
      'EVENT_PARTICIPANT_JOINED',
      'EVENT_STOCK_CONTRIBUTED',
    ]);
    expect((await notices(leadCoordinator))[1].params).toEqual({
      eventTitle: 'Simulated flood relief',
      organizationName: 'Partner Org',
      stockName: 'Rice',
      quantity: '80',
      unit: 'kg',
    });
    expect(await types(leadAdmin)).toEqual([]);
    expect(await types(partnerCoordinator)).toEqual(['LOW_STOCK']);
    expect((await notices(partnerCoordinator))[0].params).toEqual({
      stockName: 'Rice',
      availableQuantity: '20',
      lowStockThreshold: '30',
      unit: 'kg',
    });
    expect(await types(partnerStaff)).toEqual([]);
    expect(await types(partnerAdmin)).toEqual(['LOW_STOCK']); // the actor too: the alert is about the stock

    // Still low after another edit: not announced again. Restocked, then exactly at the alert level: announced,
    // to the coordinator who made the edit as well.
    await clear();
    await send(
      'patch',
      `/organizations/${partner.id}/inventory/${rice.id}`,
      partnerCoordinator,
      { availableQuantity: '10' },
    ).expect(200);
    expect(await types(partnerAdmin)).toEqual([]);
    await send(
      'patch',
      `/organizations/${partner.id}/inventory/${rice.id}`,
      partnerCoordinator,
      { availableQuantity: '50' },
    ).expect(200);
    await send(
      'patch',
      `/organizations/${partner.id}/inventory/${rice.id}`,
      partnerCoordinator,
      { availableQuantity: '30' },
    ).expect(200);
    expect(await types(partnerAdmin)).toEqual(['LOW_STOCK']);
    expect(await types(partnerCoordinator)).toEqual(['LOW_STOCK']);

    // A declined lead invitation leaves the event waiting: the system admin is asked to invite another.
    await clear();
    const waiting = await send('post', '/admin/events', sysAdmin, {
      title: 'Second relief',
    }).expect(201);
    const declined = await send(
      'post',
      `/admin/events/${waiting.body.id}/lead-invitation`,
      sysAdmin,
      { organizationId: partner.id },
    ).expect(201);
    await send(
      'post',
      `/organizations/${partner.id}/participations/${declined.body.id}/decline`,
      partnerAdmin,
    ).expect(200);
    expect(await types(sysAdmin)).toEqual(['LEAD_INVITATION_DECLINED']);
    expect((await notices(sysAdmin))[0]).toMatchObject({
      kind: 'ACTION',
      params: { eventTitle: 'Second relief', organizationName: 'Partner Org' },
    });
  });

  describe('requests and missions', () => {
    // An active event led by Lead Org; Partner Org declares 100 food packs; a member asks for 100.
    async function world() {
      const creator = await person('creator');
      const member = await person('member');
      const lead = await organization('Lead Org', [
        [await person('lead'), 'LEAD_COORDINATOR'],
        [await person('leadadmin'), 'ORG_ADMIN'],
      ]);
      const partner = await organization('Partner Org', [
        [await person('coordinator'), 'COORDINATOR'],
        [await person('staff'), 'STAFF'],
        [await person('vol1'), 'STAFF', { volunteer: true }],
        [await person('vol2'), 'STAFF', { volunteer: true }],
      ]);
      const event = await prisma.event.create({
        data: {
          createdById: creator.accountId,
          title: 'Simulated flood relief',
          status: 'ACTIVE',
        },
      });
      await prisma.eventParticipation.create({
        data: {
          eventId: event.id,
          organizationId: lead.id,
          invitedById: creator.accountId,
          role: 'LEAD',
          status: 'ACTIVE',
          acceptedAt: new Date(),
        },
      });
      const participation = await prisma.eventParticipation.create({
        data: {
          eventId: event.id,
          organizationId: partner.id,
          invitedById: creator.accountId,
          role: 'PARTICIPANT',
          status: 'ACTIVE',
          acceptedAt: new Date(),
        },
      });
      const inventory = await prisma.organizationInventory.create({
        data: {
          organizationId: partner.id,
          categoryId: seeded.food,
          locationId: seeded.bukitJalil,
          name: 'Food packs',
          unit: 'pack',
          availableQuantity: '0',
        },
      });
      const stock = await prisma.eventStockContribution.create({
        data: {
          participationId: participation.id,
          inventoryId: inventory.id,
          contributedQuantity: '100',
          remainingQuantity: '100',
        },
      });
      const created = await send(
        'post',
        `/events/${event.id}/requests`,
        member,
        {
          title: 'Food for evacuees',
          description: 'Synthetic request.',
          locationId: seeded.bukitJalil,
          items: [
            {
              categoryId: seeded.food,
              description: 'Family food packs',
              targetQuantity: '100',
              unit: 'pack',
            },
          ],
        },
      ).expect(201);
      const [leadCoordinator, leadAdmin] = lead.people;
      const [coordinator, staff, vol1, vol2] = partner.people;
      return {
        event,
        member,
        lead,
        partner,
        stock,
        leadCoordinator,
        leadAdmin,
        coordinator,
        staff,
        vol1,
        vol2,
        requestId: created.body.id as string,
        itemId: created.body.items[0].id as string,
      };
    }
    type World = Awaited<ReturnType<typeof world>>;

    const propose = (w: World, quantity: string) =>
      send(
        'post',
        `/organizations/${w.lead.id}/events/${w.event.id}/assignments`,
        w.leadCoordinator,
        { stockContributionId: w.stock.id, itemId: w.itemId, quantity },
      ).expect(201);
    const decide = (
      w: World,
      assignmentId: string,
      decision: 'accept' | 'reject',
    ) =>
      send(
        'post',
        `/organizations/${w.partner.id}/event-assignments/${assignmentId}/${decision}`,
        w.coordinator,
      ).expect(200);
    async function offer(w: World, missionId: string, volunteer: Member) {
      const res = await send(
        'post',
        `/organizations/${w.partner.id}/missions/${missionId}/volunteers`,
        w.coordinator,
        { membershipId: volunteer.membershipId },
      ).expect(201);
      return (
        res.body.volunteers as { id: string; membershipId: string }[]
      ).find((v) => v.membershipId === volunteer.membershipId)!.id;
    }

    it('new and changed requests reach the lead', async () => {
      const w = await world();
      expect(await types(w.leadCoordinator)).toEqual(['REQUEST_SUBMITTED']);
      expect((await notices(w.leadCoordinator))[0]).toMatchObject({
        kind: 'ACTION',
        subjectId: w.requestId,
        params: {
          requestTitle: 'Food for evacuees',
          eventTitle: 'Simulated flood relief',
          itemCount: 1,
        },
      });

      const added = await send(
        'post',
        `/requests/${w.requestId}/items`,
        w.member,
        {
          categoryId: seeded.water,
          description: 'Bottled water',
          targetQuantity: '50',
          unit: 'bottle',
        },
      ).expect(201);
      await send(
        'patch',
        `/requests/${w.requestId}/items/${added.body.id}`,
        w.member,
        { targetQuantity: '60' },
      ).expect(200);
      expect(await types(w.leadCoordinator)).toEqual([
        'REQUEST_SUBMITTED',
        'REQUEST_ITEM_ADDED',
        'REQUEST_ITEM_CHANGED',
      ]);
      expect(await types(w.leadAdmin)).toEqual([]);
      expect(await types(w.member)).toEqual([]);
    });

    it('a proposal, its acceptance, volunteers and completion reach the owner, the requester, the lead and the volunteers', async () => {
      const w = await world();
      await clear();
      const proposed = await propose(w, '100');
      expect(await types(w.coordinator)).toEqual(['ASSIGNMENT_PROPOSED']);
      expect((await notices(w.coordinator))[0].params).toEqual({
        itemDescription: 'Family food packs',
        requestTitle: 'Food for evacuees',
        quantity: '100',
        unit: 'pack',
        stockName: 'Food packs',
        eventTitle: 'Simulated flood relief',
        eventId: w.event.id,
      });
      expect(await types(w.staff)).toEqual([]);

      const accepted = await decide(w, proposed.body.id, 'accept');
      const missionId = accepted.body.missionId as string;
      expect(await types(w.member)).toEqual(['ASSIGNMENT_ACCEPTED']);
      expect((await notices(w.member))[0]).toMatchObject({
        subjectType: 'Mission',
        subjectId: missionId,
        params: { organizationName: 'Partner Org', quantity: '100' },
      });
      expect(await types(w.leadCoordinator)).toEqual(['ASSIGNMENT_ACCEPTED']);

      const first = await offer(w, missionId, w.vol1);
      const second = await offer(w, missionId, w.vol2);
      expect(await types(w.vol1)).toEqual(['VOLUNTEER_OFFERED']);
      await clear();
      await send(
        'post',
        `/volunteer-assignments/${first}/accept`,
        w.vol1,
      ).expect(200);
      await send(
        'post',
        `/volunteer-assignments/${second}/accept`,
        w.vol2,
      ).expect(200);
      expect(await types(w.coordinator)).toEqual([
        'VOLUNTEER_ACCEPTED',
        'VOLUNTEER_ACCEPTED',
      ]);
      expect((await notices(w.coordinator))[0].params).toEqual({
        itemDescription: 'Family food packs',
        volunteerName: 'vol1',
      });

      await clear();
      const req = request(app.getHttpServer())
        .post(`${API}/missions/${missionId}/completion`)
        .set('Cookie', w.vol1.cookie)
        .set('Origin', ORIGIN)
        .set('X-CSRF-Token', w.vol1.csrfToken);
      req.attach('photos', photo, {
        filename: 'proof.jpg',
        contentType: 'image/jpeg',
      });
      await req.expect(200);
      expect(await types(w.member)).toEqual([
        'MISSION_COMPLETED',
        'ITEM_TARGET_MET',
        'REQUEST_TARGET_MET',
      ]);
      expect((await notices(w.member))[0].params).toMatchObject({
        photoCount: 1,
        organizationName: 'Partner Org',
      });
      expect(await types(w.leadCoordinator)).toEqual([
        'MISSION_COMPLETED',
        'ITEM_TARGET_MET',
        'REQUEST_TARGET_MET',
      ]);
      expect(await types(w.coordinator)).toEqual(['MISSION_COMPLETED']);
      expect(await types(w.vol2)).toEqual(['MISSION_COMPLETED']);
      expect(await types(w.vol1)).toEqual([]); // the actor
    });

    it('a withdrawal, a rejection, a decline and a cancellation reach whoever must act next', async () => {
      const w = await world();
      await clear();
      const withdrawn = await propose(w, '10');
      await send(
        'post',
        `/organizations/${w.lead.id}/events/${w.event.id}/assignments/${withdrawn.body.id}/withdraw`,
        w.leadCoordinator,
      ).expect(200);
      expect(await types(w.coordinator)).toEqual([
        'ASSIGNMENT_PROPOSED',
        'ASSIGNMENT_WITHDRAWN',
      ]);

      const refused = await propose(w, '20');
      await decide(w, refused.body.id, 'reject');
      expect(await types(w.leadCoordinator)).toEqual(['ASSIGNMENT_REJECTED']);
      expect((await notices(w.leadCoordinator))[0].kind).toBe('ACTION');

      const missionId = (
        await decide(w, (await propose(w, '40')).body.id, 'accept')
      ).body.missionId as string;
      const declinedOffer = await offer(w, missionId, w.vol2);
      await send(
        'post',
        `/volunteer-assignments/${declinedOffer}/decline`,
        w.vol2,
      ).expect(200);
      expect((await notices(w.coordinator)).at(-1)).toMatchObject({
        type: 'VOLUNTEER_DECLINED',
        kind: 'ACTION',
      });
      await send(
        'post',
        `/volunteer-assignments/${await offer(w, missionId, w.vol1)}/accept`,
        w.vol1,
      ).expect(200);

      await clear();
      await send('post', `/missions/${missionId}/cancel`, w.member, {
        reason: 'The road to the relief point is closed by flooding.',
      }).expect(200);
      expect(await types(w.coordinator)).toEqual(['MISSION_CANCELLED']);
      expect(await types(w.vol1)).toEqual(['MISSION_CANCELLED']);
      expect(await types(w.leadCoordinator)).toEqual(['ALLOCATION_REOPENED']);
      expect((await notices(w.leadCoordinator))[0].params).toEqual({
        itemDescription: 'Family food packs',
        requestTitle: 'Food for evacuees',
        quantity: '40',
        unit: 'pack',
      });
      expect(await types(w.member)).toEqual([]); // the actor
      expect(
        JSON.stringify(await prisma.notification.findMany()),
      ).not.toContain('closed by flooding');
    });
  });

  it('an organization withdrawal reaches its other wallet holders when it starts and when it settles', async () => {
    const orgAdmin = await person('orgadmin');
    const leadCoordinator = await person('leadcoordinator');
    const coordinator = await person('coordinator');
    const org = await organization('Relief Org', [
      [orgAdmin, 'ORG_ADMIN'],
      [leadCoordinator, 'LEAD_COORDINATOR'],
      [coordinator, 'COORDINATOR'],
    ]);
    chain.fund(org.wallet.address, chainService.toUnits('100'));

    const started = await send(
      'post',
      `/organizations/${org.id}/wallet/off-ramp`,
      leadCoordinator,
      { tokenAmount: '40' },
    ).expect(201);
    expect(await types(orgAdmin)).toEqual(['ORGANIZATION_WITHDRAWAL_STARTED']);
    expect((await notices(orgAdmin))[0].params).toEqual({
      tokenAmount: '40',
      memberName: 'leadcoordinator',
    });
    expect(await types(leadCoordinator)).toEqual([]);
    expect(await types(coordinator)).toEqual([]);

    transak.setOrder({
      id: 'tk-org',
      partnerOrderId: started.body.order.id,
      isBuyOrSell: 'SELL',
      status: 'AWAITING_PAYMENT_FROM_USER',
      walletAddress: '0x' + 'ab'.repeat(20),
      cryptoAmount: '40',
    });
    await app.get(ProviderOrderService).sweep(new Date());
    transak.setOrder({
      id: 'tk-org',
      isBuyOrSell: 'SELL',
      status: 'COMPLETED',
    });
    await app.get(ProviderOrderService).sweep(new Date());
    expect(await types(orgAdmin)).toEqual([
      'ORGANIZATION_WITHDRAWAL_STARTED',
      'ORGANIZATION_WITHDRAWAL_PAID_OUT',
    ]);
  });

  it('alerts the system admins once a day while anchoring is stuck or Transak keeps refusing', async () => {
    const sysAdmin = await admin();
    const member = await person('member');
    const health = app.get(SystemHealthService);
    const now = new Date();
    await expect(health.check(now)).resolves.toEqual([]);

    const anHourAgo = new Date(now.getTime() - 61 * 60_000);
    await prisma.anchorBatch.create({
      data: {
        contractAddress: '0x' + '1'.repeat(40),
        number: 0,
        root: '0x' + '2'.repeat(64),
        leafCount: 1,
        attempts: 3,
        createdAt: anHourAgo,
      },
    });
    const wallet = (await wallets.findByAccountId(member.accountId))!;
    for (let i = 0; i < 3; i++) {
      await prisma.providerOrder.create({
        data: {
          accountId: member.accountId,
          walletId: wallet.id,
          purpose: 'ON_RAMP',
          mode: 'SANDBOX',
          provider: 'TRANSAK',
          status: 'FAILED',
          fiatAmount: '10',
          fiatCurrency: 'MYR',
        },
      });
    }

    await expect(health.check(now)).resolves.toEqual([
      'ANCHORING_STALLED',
      'TRANSAK_REFUSING',
    ]);
    await health.check(new Date(now.getTime() + 60_000));
    const alerts = await notices(sysAdmin);
    expect(alerts.map((n) => (n.params as { check: string }).check)).toEqual([
      'ANCHORING_STALLED',
      'TRANSAK_REFUSING',
    ]);
    expect(alerts[0]).toMatchObject({
      kind: 'ACTION',
      type: 'SYSTEM_HEALTH_ALERT',
      activityId: null,
      sourceKey: `health:ANCHORING_STALLED:${now.toISOString().slice(0, 10)}`,
    });
    expect(await types(member)).toEqual([]);
  });
});
