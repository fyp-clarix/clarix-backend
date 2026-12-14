import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import type { MembershipRole } from '../src/generated/prisma/enums.js';
import sharp from 'sharp';
import { ProofStorageService } from '../src/features/storage/proof-storage.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  API,
  ORIGIN,
  createTestApp,
  login,
  register,
  resetDatabase,
  seeded,
} from './e2e/helpers.js';

type Person = { cookie: string; csrfToken: string; accountId: string };
const MONETARY = '019a4b00-0000-7000-8000-000000000011';

// Phase 3 of the multi-agent system (2026-12-01): suggestions are announced once, decisions are audit-logged,
// shortage alerts only acknowledge, and urgency is readable by the people running the event.
describe('Agent outputs (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const service = () => `Service ${process.env.AGENT_SERVICE_TOKEN}`;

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
    const created = await register(app, { email, displayName: name }).expect(
      201,
    );
    return {
      accountId: created.body.id as string,
      ...(await login(app, { email })),
    };
  }

  const http = () => request(app.getHttpServer());
  const asUser = (
    method: 'get' | 'post',
    path: string,
    who: Person,
    body?: object,
  ) => {
    const req = http()[method](`${API}${path}`).set('Cookie', who.cookie);
    return method === 'get'
      ? req
      : req
          .set('Origin', ORIGIN)
          .set('X-CSRF-Token', who.csrfToken)
          .send(body ?? {});
  };
  const internal = (path: string, body: object) =>
    http()
      .post(`${API}/internal/agent${path}`)
      .set('Authorization', service())
      .send(body);

  async function organization(
    name: string,
    members: [Person, MembershipRole][],
  ) {
    const org = await prisma.organization.create({
      data: {
        applicantId: members[0][0].accountId,
        name,
        type: 'NGO',
        verificationStatus: 'VERIFIED',
      },
    });
    for (const [who, role] of members)
      await prisma.organizationMembership.create({
        data: { organizationId: org.id, accountId: who.accountId, role },
      });
    return org;
  }

  // An active event led by Lead Org; a member asks for food packs; Outsider Org takes no part.
  async function world() {
    const lead = await person('lead');
    const coordinator = await person('coordinator');
    const member = await person('member');
    const outsider = await person('outsider');
    const leadOrg = await organization('Lead Org', [
      [lead, 'LEAD_COORDINATOR'],
      [coordinator, 'COORDINATOR'],
    ]);
    await organization('Outsider Org', [[outsider, 'LEAD_COORDINATOR']]);
    const event = await prisma.event.create({
      data: {
        createdById: lead.accountId,
        title: 'Simulated flood relief',
        status: 'ACTIVE',
      },
    });
    await prisma.eventParticipation.create({
      data: {
        eventId: event.id,
        organizationId: leadOrg.id,
        invitedById: lead.accountId,
        role: 'LEAD',
        status: 'ACTIVE',
        acceptedAt: new Date(),
      },
    });
    const created = await asUser(
      'post',
      `/events/${event.id}/requests`,
      member,
      {
        title: 'Food',
        description: 'Synthetic.',
        locationId: seeded.bukitJalil,
        items: [
          {
            categoryId: seeded.food,
            description: 'Food packs',
            targetQuantity: '60',
            unit: 'pack',
          },
        ],
      },
    ).expect(201);
    return {
      lead,
      coordinator,
      member,
      outsider,
      leadOrg,
      event,
      requestId: created.body.id as string,
      itemId: created.body.items[0].id as string,
    };
  }

  const shortage = (
    w: Awaited<ReturnType<typeof world>>,
    explanation = 'No declared stock covers this item.',
  ) =>
    internal('/recommendations', {
      type: 'SHORTAGE_ALERT',
      eventId: w.event.id,
      itemId: w.itemId,
      reviewerOrganizationId: w.leadOrg.id,
      ruleVersion: 'match-v1',
      safeInputSnapshot: {},
      proposedAction: { organizations: [] },
      explanation,
    }).expect(201);

  const readyNotices = () =>
    prisma.notification.findMany({ where: { type: 'RECOMMENDATION_READY' } });

  it('announces a suggestion to the reviewer organization’s lead coordinators once, not on each refresh', async () => {
    const w = await world();
    const first = await shortage(w);
    await shortage(w, 'Still no stock.');

    const notices = await readyNotices();
    expect(notices).toMatchObject([
      {
        recipientId: w.lead.accountId,
        subjectId: first.body.id,
        params: {
          recommendationType: 'SHORTAGE_ALERT',
          eventTitle: 'Simulated flood relief',
          itemDescription: 'Food packs',
        },
      },
    ]);
  });

  it('logs every decision for audit; a shortage alert only acknowledges and executes nothing', async () => {
    const w = await world();
    const alert = await shortage(w);
    await asUser(
      'post',
      `/recommendations/${alert.body.id}/approve`,
      w.coordinator,
      { reason: 'Seen' },
    ).expect(403);
    const approved = await asUser(
      'post',
      `/recommendations/${alert.body.id}/approve`,
      w.lead,
      { reason: 'Seen' },
    ).expect(200);
    expect(approved.body).toMatchObject({
      status: 'APPROVED',
      decision: { outcome: 'APPROVED', execution: null },
      subject: {
        eventTitle: 'Simulated flood relief',
        itemDescription: 'Food packs',
      },
    });

    await expect(
      prisma.activityLog.findMany({ where: { subjectId: alert.body.id } }),
    ).resolves.toMatchObject([
      {
        action: 'RECOMMENDATION_APPROVED',
        actorId: w.lead.accountId,
        safeAfter: { type: 'SHORTAGE_ALERT', status: 'APPROVED' },
      },
    ]);
    // The free-text reason is kept with the decision, never in the public log.
    expect(
      JSON.stringify(
        await prisma.activityLog.findMany({
          where: { subjectId: alert.body.id },
        }),
      ),
    ).not.toContain('Seen');
    await expect(prisma.eventAssignment.count()).resolves.toBe(0);
  });

  it('shows urgency, most urgent first, to members of organizations taking part and the admin only', async () => {
    const w = await world();
    const second = await asUser(
      'post',
      `/events/${w.event.id}/requests`,
      w.member,
      {
        title: 'Water',
        description: 'Synthetic.',
        locationId: seeded.bukitJalil,
        items: [
          {
            categoryId: seeded.water,
            description: 'Water',
            targetQuantity: '100',
            unit: 'bottle',
          },
        ],
      },
    ).expect(201);
    const score = (requestId: string, value: number) =>
      internal('/urgency', {
        requestId,
        ruleVersion: 'urgency-v1',
        score: value,
        scoreBreakdown: { needType: value / 2 },
        safeInputSnapshot: {},
        explanation: 'Synthetic.',
      }).expect(201);
    await score(w.requestId, 40);
    await score(w.requestId, 55); // newer replaces older
    await score(second.body.id, 90);

    const list = await asUser(
      'get',
      `/events/${w.event.id}/urgency`,
      w.coordinator,
    ).expect(200);
    expect(
      list.body.items.map((i: { requestTitle: string; score: number }) => [
        i.requestTitle,
        i.score,
      ]),
    ).toEqual([
      ['Water', 90],
      ['Food', 55],
    ]);
    await asUser('get', `/events/${w.event.id}/urgency`, w.outsider).expect(
      404,
    );
    await asUser('get', `/events/${w.event.id}/urgency`, w.member).expect(404);
    await asUser('get', '/admin/appeals/urgency', w.lead).expect(403);
  });

  it('lets the admin see appeal urgency', async () => {
    const w = await world();
    const appeal = await asUser('post', '/appeals', w.member, {
      title: 'Filters',
      description: 'Synthetic.',
      locationId: seeded.bukitJalil,
      items: [
        {
          categoryId: MONETARY,
          description: 'Filters',
          targetQuantity: '3',
          unit: 'TRNSK',
        },
      ],
    }).expect(201);
    await internal('/urgency', {
      requestId: appeal.body.id,
      ruleVersion: 'urgency-v1',
      score: 61.5,
      scoreBreakdown: {},
      safeInputSnapshot: {},
      explanation: 'Synthetic.',
    }).expect(201);
    const admin = await person('root');
    await prisma.account.update({
      where: { id: admin.accountId },
      data: { platformRole: 'SYSTEM_ADMIN' },
    });
    const list = await asUser('get', '/admin/appeals/urgency', admin).expect(
      200,
    );
    expect(list.body.items).toMatchObject([
      { requestTitle: 'Filters', score: 61.5 },
    ]);
  });

  // Phase 4: volunteer suggestions, stalled-mission reminders, review flags, briefings.
  async function mission(w: Awaited<ReturnType<typeof world>>) {
    const volunteer = await person('volunteer');
    const membership = await prisma.organizationMembership.create({
      data: {
        organizationId: w.leadOrg.id,
        accountId: volunteer.accountId,
        role: 'STAFF',
        volunteerEnabled: true,
      },
    });
    const commitment = await prisma.commitment.create({
      data: {
        itemId: w.itemId,
        contributorOrganizationId: w.leadOrg.id,
        acceptedQuantity: '20',
      },
    });
    const created = await prisma.mission.create({
      data: { commitmentId: commitment.id },
    });
    return { volunteer, membershipId: membership.id, missionId: created.id };
  }

  it('sends a volunteer suggestion to the contributing coordinators, replaced by mission, and approval offers', async () => {
    const w = await world();
    const m = await mission(w);
    const suggest = () =>
      internal('/recommendations', {
        type: 'VOLUNTEER_MATCH',
        eventId: w.event.id,
        itemId: w.itemId,
        reviewerOrganizationId: w.leadOrg.id,
        ruleVersion: 'volunteer-v1',
        safeInputSnapshot: {},
        proposedAction: {
          missionId: m.missionId,
          membershipIds: [m.membershipId],
        },
        explanation: 'Least busy volunteer.',
        subjectKey: `mission:${m.missionId}`,
      }).expect(201);
    const first = await suggest();
    const second = await suggest();
    await expect(
      prisma.agentRecommendation.findUniqueOrThrow({
        where: { id: first.body.id },
      }),
    ).resolves.toMatchObject({ status: 'STALE' });
    const notified = (await readyNotices()).map((n) => n.recipientId).sort();
    expect(notified).toEqual(
      [w.lead.accountId, w.coordinator.accountId].sort(),
    );

    await asUser(
      'post',
      `/recommendations/${second.body.id}/approve`,
      w.coordinator,
      { reason: 'Go' },
    ).expect(200);
    await expect(
      prisma.volunteerAssignment.findMany({
        where: { missionId: m.missionId },
      }),
    ).resolves.toMatchObject([
      { membershipId: m.membershipId, status: 'OFFERED' },
    ]);
  });

  // 2026-12-14: a suggestion never outlives what it is about; listing re-checks pending ones.
  it('marks a pending volunteer suggestion stale once its mission is cancelled, before listing it', async () => {
    const w = await world();
    const m = await mission(w);
    const made = await internal('/recommendations', {
      type: 'VOLUNTEER_MATCH',
      eventId: w.event.id,
      itemId: w.itemId,
      reviewerOrganizationId: w.leadOrg.id,
      ruleVersion: 'volunteer-v1',
      safeInputSnapshot: {},
      proposedAction: {
        missionId: m.missionId,
        membershipIds: [m.membershipId],
      },
      explanation: 'Least busy volunteer.',
      subjectKey: `mission:${m.missionId}`,
    }).expect(201);
    const pending = async () =>
      (
        await asUser(
          'get',
          '/recommendations?status=PENDING',
          w.coordinator,
        ).expect(200)
      ).body.items.map((r: { id: string }) => r.id);
    expect(await pending()).toContain(made.body.id);

    await prisma.mission.update({
      where: { id: m.missionId },
      data: { status: 'CANCELLED' },
    });
    expect(await pending()).not.toContain(made.body.id);
    await expect(
      prisma.agentRecommendation.findUniqueOrThrow({
        where: { id: made.body.id },
      }),
    ).resolves.toMatchObject({
      status: 'STALE',
      staleReason: 'the mission is no longer open',
    });
  });

  it('reminds the right people about a stalled mission, at most once a day per stage', async () => {
    const w = await world();
    const m = await mission(w);
    const remind = (stage: string) =>
      internal('/reminders', {
        missionId: m.missionId,
        stage,
        hours: 30,
      }).expect(204);
    await remind('NO_VOLUNTEER');
    await remind('NO_VOLUNTEER');
    const stalled = await prisma.notification.findMany({
      where: { type: 'MISSION_STALLED' },
    });
    expect(stalled.map((n) => n.recipientId).sort()).toEqual(
      [w.lead.accountId, w.coordinator.accountId].sort(),
    );
    expect(stalled[0].params).toMatchObject({
      itemDescription: 'Food packs',
      requestTitle: 'Food',
      stage: 'NO_VOLUNTEER',
      hours: 30,
    });

    // An unanswered offer reminds only the volunteer it was offered to.
    await prisma.volunteerAssignment.create({
      data: { missionId: m.missionId, membershipId: m.membershipId },
    });
    await remind('OFFER_UNANSWERED');
    await expect(
      prisma.notification.findMany({
        where: {
          type: 'MISSION_STALLED',
          params: { path: ['stage'], equals: 'OFFER_UNANSWERED' },
        },
      }),
    ).resolves.toMatchObject([{ recipientId: m.volunteer.accountId }]);
  });

  it('sends a flag with no organization to the admins, who acknowledge it', async () => {
    const w = await world();
    const admin = await person('root');
    await prisma.account.update({
      where: { id: admin.accountId },
      data: { platformRole: 'SYSTEM_ADMIN' },
    });
    const flag = await internal('/recommendations', {
      type: 'REVIEW_FLAG',
      ruleVersion: 'flags-v1',
      safeInputSnapshot: {},
      proposedAction: {
        kind: 'SUSPICIOUS_APPEAL',
        requestId: w.requestId,
        reasons: ['new account'],
      },
      explanation: 'Posted by an account under a day old.',
      subjectKey: `appeal:${w.requestId}`,
    }).expect(201);
    await internal('/recommendations', {
      type: 'REVIEW_FLAG',
      ruleVersion: 'flags-v1',
      safeInputSnapshot: {},
      proposedAction: { kind: 'MADE_UP' },
      explanation: 'x',
    }).expect(400);
    await expect(readyNotices()).resolves.toMatchObject([
      { recipientId: admin.accountId },
    ]);
    await asUser('post', `/recommendations/${flag.body.id}/approve`, w.lead, {
      reason: 'ok',
    }).expect(403);
    await asUser('post', `/recommendations/${flag.body.id}/approve`, admin, {
      reason: 'Checked',
    }).expect(200);
  });

  // Delivery evidence review (evidence-v1, 2026-12-14): flag and notify only, never change the mission.
  it('tells the requester and the lead why delivery proof looks wrong, and leaves the mission as it is', async () => {
    const w = await world();
    const m = await mission(w);
    await prisma.mission.update({ where: { id: m.missionId }, data: { status: 'COMPLETED' } });
    const evidenceFlag = (overrides: object = {}) => ({
      type: 'REVIEW_FLAG',
      eventId: w.event.id,
      reviewerOrganizationId: w.leadOrg.id,
      ruleVersion: 'evidence-v1',
      safeInputSnapshot: {},
      proposedAction: {
        kind: 'SUSPICIOUS_EVIDENCE',
        missionId: m.missionId,
        requestId: w.requestId,
        reasons: ['REUSED_PHOTO', 'TOO_FAST'],
        photoReview: { confidence: 0.9, notes: ['boxes of food on a table'] },
      },
      explanation: 'The delivery proof for Food packs may need a look.',
      subjectKey: `evidence:${m.missionId}`,
      ...overrides,
    });

    // A mission of another request, or an unknown reason, is refused.
    await internal('/recommendations', evidenceFlag({ proposedAction: { ...evidenceFlag().proposedAction, requestId: w.event.id } })).expect(400);
    await internal('/recommendations', evidenceFlag({ proposedAction: { ...evidenceFlag().proposedAction, reasons: ['LOOKS_ODD'] } })).expect(400);

    await internal('/recommendations', evidenceFlag()).expect(201);
    // A refresh replaces it without telling anyone again.
    const flag = await internal('/recommendations', evidenceFlag({ explanation: 'Refreshed.' })).expect(201);
    // An AI reading's notes are short phrases, never essays.
    await internal('/recommendations', evidenceFlag({ proposedAction: { ...evidenceFlag().proposedAction, photoReview: { confidence: 0.9, notes: ['x'.repeat(201)] } } })).expect(400);

    // Once, to the member who asked and the lead's lead coordinators (not its other coordinators), with the reasons.
    const notices = await prisma.notification.findMany({ where: { type: 'DELIVERY_EVIDENCE_FLAGGED' }, orderBy: { recipientId: 'asc' } });
    expect(notices.map((n) => n.recipientId).sort()).toEqual([w.lead.accountId, w.member.accountId].sort());
    for (const n of notices)
      expect(n).toMatchObject({
        subjectType: 'Mission',
        subjectId: m.missionId,
        params: { itemDescription: 'Food packs', requestTitle: 'Food', organizationName: 'Lead Org', reasons: ['REUSED_PHOTO', 'TOO_FAST'] },
      });
    await expect(readyNotices()).resolves.toEqual([]);

    // The lead acknowledges; the mission and its portion are untouched.
    // The requester is told, but deciding is the lead's: to anyone else the flag doesn't exist.
    await asUser('post', `/recommendations/${flag.body.id}/approve`, w.member, { reason: 'x' }).expect(404);
    await asUser('post', `/recommendations/${flag.body.id}/approve`, w.lead, { reason: 'Asked the contributor' }).expect(200);
    await expect(prisma.mission.findUniqueOrThrow({ where: { id: m.missionId } })).resolves.toMatchObject({ status: 'COMPLETED' });
    await expect(prisma.aidRequest.findUniqueOrThrow({ where: { id: w.requestId } })).resolves.toMatchObject({ status: 'OPEN' });
  });

  it('streams a completed mission’s proof photo to the agents service only', async () => {
    const w = await world();
    const m = await mission(w);
    const { commitmentId } = await prisma.mission.findUniqueOrThrow({ where: { id: m.missionId } });
    const photo = await sharp({ create: { width: 320, height: 240, channels: 3, background: '#7a6f5c' } }).jpeg().toBuffer();
    const stored = await app.get(ProofStorageService).store(photo);
    const declaration = await prisma.completionDeclaration.create({
      data: { commitmentId, submittedById: w.lead.accountId, claimedQuantity: '20', proofs: { create: stored } },
      select: { proofs: { select: { id: true } } },
    });
    const path = `${API}/internal/agent/missions/${m.missionId}/proofs/${declaration.proofs[0].id}`;

    // Not completed yet: nothing to review.
    await http().get(path).set('Authorization', service()).expect(404);
    await prisma.mission.update({ where: { id: m.missionId }, data: { status: 'COMPLETED' } });

    const res = await http().get(path).set('Authorization', service()).buffer(true).expect(200);
    expect(res.headers['content-type']).toBe(stored.contentType);
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(Number(res.headers['content-length'])).toBe(stored.byteSize);
    // A person, even the lead, can't use the service route.
    const blocked = await asUser('get', path.slice(API.length), w.lead);
    expect([401, 403]).toContain(blocked.status);
    await http().get(path).expect((r) => expect([401, 403]).toContain(r.status));
  });

  it('serves the newest briefing to the organizations taking part only', async () => {
    const w = await world();
    await asUser('get', `/events/${w.event.id}/briefing`, w.lead).expect(404);
    const brief = (summary: string) =>
      internal('/briefings', {
        eventId: w.event.id,
        ruleVersion: 'briefing-v1',
        facts: { openRequests: 1 },
        factsHash: 'a'.repeat(64),
        summary,
        writtenBy: 'TEMPLATE',
      }).expect(201);
    await brief('Older.');
    await brief('One open request.');
    const read = await asUser(
      'get',
      `/events/${w.event.id}/briefing`,
      w.coordinator,
    ).expect(200);
    expect(read.body).toMatchObject({
      summary: 'One open request.',
      facts: { openRequests: 1 },
      writtenBy: 'TEMPLATE',
    });
    await asUser('get', `/events/${w.event.id}/briefing`, w.outsider).expect(
      404,
    );
  });

  it('lets the event lead override urgency, keeps the override through re-scoring, and logs it without the reason', async () => {
    const w = await world();
    const override = (who: Person, body: object) =>
      asUser('post', `/requests/${w.requestId}/urgency/override`, who, body);
    await override(w.lead, {
      score: 90,
      reason: 'Babies at the centre',
    }).expect(409); // nothing to override yet
    const score = (value: number) =>
      internal('/urgency', {
        requestId: w.requestId,
        ruleVersion: 'urgency-v1',
        score: value,
        scoreBreakdown: {},
        safeInputSnapshot: {},
        explanation: 'Synthetic.',
      }).expect(201);
    await score(40);

    await override(w.coordinator, { score: 90, reason: 'x' }).expect(403);
    await override(w.outsider, { score: 90, reason: 'x' }).expect(403);
    await override(w.lead, {
      score: 90,
      reason: 'Babies at the centre',
    }).expect(204);
    await score(45); // the agent re-scores: the person's score stays
    const list = await asUser(
      'get',
      `/events/${w.event.id}/urgency`,
      w.lead,
    ).expect(200);
    expect(list.body.items[0]).toMatchObject({
      score: 90,
      agentScore: 45,
      overrideScore: 90,
      overrideReason: 'Babies at the centre',
    });

    await request(app.getHttpServer())
      .delete(`${API}/requests/${w.requestId}/urgency/override`)
      .set('Cookie', w.lead.cookie)
      .set('Origin', ORIGIN)
      .set('X-CSRF-Token', w.lead.csrfToken)
      .expect(204);
    const after = await asUser(
      'get',
      `/events/${w.event.id}/urgency`,
      w.lead,
    ).expect(200);
    expect(after.body.items[0]).toMatchObject({
      score: 45,
      overrideScore: null,
    });

    const logs = await prisma.activityLog.findMany({
      where: { subjectId: w.requestId, action: { startsWith: 'URGENCY' } },
      orderBy: { occurredAt: 'asc' },
    });
    expect(logs.map((l) => [l.action, l.safeAfter])).toEqual([
      ['URGENCY_OVERRIDDEN', { overrideScore: 90 }],
      ['URGENCY_OVERRIDE_CLEARED', { overrideScore: null }],
    ]);
    expect(JSON.stringify(logs)).not.toContain('Babies');
  });
});
