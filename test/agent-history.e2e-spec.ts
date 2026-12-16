import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { bodyHash } from '../src/features/auth/delegation/copilot-action-gate.js';
import { DelegationService } from '../src/features/auth/delegation/delegation.service.js';
import { NUDGE_THREAD_TITLE } from '../src/features/copilot/copilot.service.js';
import type {
  MembershipRole,
  PendingActionStatus,
} from '../src/generated/prisma/enums.js';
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

type Person = { cookie: string; csrfToken: string; accountId: string };
type Row = {
  id: string;
  source: string;
  outcome: string;
  title: string;
  event: { id: string; title: string } | null;
  record: { kind: string; id: string; eventId: string | null } | null;
};

const MINUTE = 60_000;

// The agent's action history (2026-12-16): what was carried out after a person approved it, for the approver's
// organization only, placed under its event with no column for either.
describe('Agent action history (e2e)', () => {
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

  const http = () => request(app.getHttpServer());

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

  const history = (who: Person, query = '') =>
    asUser('get', `/agent/actions${query}`, who);
  const titles = (res: request.Response) =>
    (res.body.items as Row[]).map((row) => row.title);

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
        data: {
          organizationId: org.id,
          accountId: who.accountId,
          role,
          joinedAt: new Date(Date.now() - 24 * 60 * MINUTE),
        },
      });
    return org;
  }

  async function event(title: string, leadOrgId: string, by: Person) {
    const created = await prisma.event.create({
      data: { createdById: by.accountId, title, status: 'ACTIVE' },
    });
    const participation = await prisma.eventParticipation.create({
      data: {
        eventId: created.id,
        organizationId: leadOrgId,
        invitedById: by.accountId,
        role: 'LEAD',
        status: 'ACTIVE',
        acceptedAt: new Date(),
      },
    });
    return { ...created, participationId: participation.id };
  }

  // Lead Org runs two events and declared 100 food packs for the flood; Other Org is somebody else's.
  async function world() {
    const lead = await person('lead');
    const coordinator = await person('coordinator');
    const staff = await person('staff');
    const outsider = await person('outsider');
    const stranger = await person('stranger');
    const org = await organization('Lead Org', [
      [lead, 'LEAD_COORDINATOR'],
      [coordinator, 'COORDINATOR'],
      [staff, 'STAFF'],
    ]);
    const other = await organization('Other Org', [
      [outsider, 'LEAD_COORDINATOR'],
    ]);
    const flood = await event('Simulated flood relief', org.id, lead);
    const fire = await event('Simulated fire relief', org.id, lead);
    const inventory = await prisma.organizationInventory.create({
      data: {
        organizationId: org.id,
        categoryId: seeded.food,
        locationId: seeded.bukitJalil,
        name: 'Food pack',
        unit: 'pack',
        availableQuantity: '0',
      },
    });
    const stock = await prisma.eventStockContribution.create({
      data: {
        participationId: flood.participationId,
        inventoryId: inventory.id,
        contributedQuantity: '100',
        remainingQuantity: '100',
      },
    });
    const asked = await asUser(
      'post',
      `/events/${flood.id}/requests`,
      stranger,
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
      staff,
      outsider,
      stranger,
      org,
      other,
      flood,
      fire,
      inventory,
      stock,
      requestId: asked.body.id as string,
      itemId: asked.body.items[0].id as string,
    };
  }

  const threads = new Map<string, string>();
  beforeEach(() => threads.clear());

  /** An approved action as the copilot leaves it, written straight to the tables: `agoMinutes` orders the list. */
  async function action(
    who: Person,
    title: string,
    path: string,
    options: {
      method?: string;
      body?: object;
      status?: PendingActionStatus;
      nudge?: boolean;
      agoMinutes?: number;
      used?: boolean;
      expired?: boolean;
    } = {},
  ) {
    const nudge = options.nudge ?? true;
    const status = options.status ?? 'EXECUTED';
    const key = `${who.accountId}:${nudge}`;
    if (!threads.has(key)) {
      const thread = await prisma.copilotThread.create({
        data: {
          accountId: who.accountId,
          title: nudge ? NUDGE_THREAD_TITLE : 'Planning the week',
        },
      });
      threads.set(key, thread.id);
    }
    const at = new Date(Date.now() - (options.agoMinutes ?? 1) * MINUTE);
    const body = options.body ?? { private: 'never returned' };
    return prisma.pendingAction.create({
      data: {
        threadId: threads.get(key)!,
        accountId: who.accountId,
        tool: 'some_tool',
        method: options.method ?? 'POST',
        path,
        body,
        bodyHash: bodyHash(body),
        summary: { title, fields: [{ label: 'What', value: title }] },
        status,
        createdAt: at,
        decidedAt: status === 'PENDING' ? null : at,
        consumedAt:
          (options.used ?? ['EXECUTED', 'FAILED'].includes(status)) ? at : null,
        expiresAt: new Date(
          options.expired ? at.getTime() + MINUTE : Date.now() + 15 * MINUTE,
        ),
      },
    });
  }

  it('shows an organization the changes approved for it, and nothing of another organization or a person’s own', async () => {
    const w = await world();
    await action(w.lead, 'Add stock', `/organizations/${w.org.id}/inventory`, {
      agoMinutes: 4,
    });
    await action(
      w.coordinator,
      'Invite an organization to take part',
      `/events/${w.flood.id}/participants`,
      { agoMinutes: 3, nudge: false },
    );
    await action(w.lead, 'File an appeal for us', '/appeals', {
      agoMinutes: 2,
      body: { title: 'Pumps', asOrganization: true },
    });
    // A person's own business, whoever they work for: never in the organization's history.
    await action(w.lead, 'File my own appeal', '/appeals', {
      body: { title: 'Mine' },
    });
    await action(
      w.lead,
      'Donate',
      `/requests/${w.requestId}/items/${w.itemId}/donations`,
    );
    await action(w.lead, 'Read notifications', '/notifications/read-all');
    await action(w.lead, 'Change my picture', '/auth/me/avatar', {
      method: 'PUT',
    });
    // Another organization's change.
    await action(
      w.outsider,
      'Add their stock',
      `/organizations/${w.other.id}/inventory`,
    );

    const mine = await history(w.coordinator).expect(200);
    expect(mine.headers['cache-control']).toBe('no-store');
    expect(titles(mine)).toEqual([
      'File an appeal for us',
      'Invite an organization to take part',
      'Add stock',
    ]);
    expect(mine.body).toMatchObject({ total: 3, limit: 20, offset: 0 });
    expect(mine.body.items[1]).toEqual({
      id: expect.any(String),
      source: 'CHAT',
      outcome: 'DONE',
      title: 'Invite an organization to take part',
      fields: [{ label: 'What', value: 'Invite an organization to take part' }],
      event: { id: w.flood.id, title: 'Simulated flood relief' },
      approvedBy: {
        id: w.coordinator.accountId,
        displayName: 'coordinator',
        avatarUrl: null,
      },
      approvedAt: expect.any(String),
      record: null,
    });
    // What was sent is never returned: only the card the approver saw.
    expect(JSON.stringify(mine.body)).not.toContain('never returned');
    expect(JSON.stringify(mine.body)).not.toContain('/organizations/');

    const theirs = await history(w.outsider).expect(200);
    expect(titles(theirs)).toEqual(['Add their stock']);
  });

  it('counts an action for the organization its approver belonged to at the time', async () => {
    const w = await world();
    await action(
      w.stranger,
      'Invited before joining',
      `/events/${w.fire.id}/participants`,
      { agoMinutes: 30 },
    );
    // The stranger joins afterwards: what they approved before is not the organization's.
    await prisma.organizationMembership.create({
      data: {
        organizationId: w.org.id,
        accountId: w.stranger.accountId,
        role: 'COORDINATOR',
        joinedAt: new Date(Date.now() - 10 * MINUTE),
      },
    });
    await action(
      w.stranger,
      'Invite a partner',
      `/events/${w.fire.id}/participants`,
    );

    expect(titles(await history(w.lead).expect(200))).toEqual([
      'Invite a partner',
    ]);
  });

  it('places each change under its event, or under General, and filters by either', async () => {
    const w = await world();
    const commitment = await prisma.commitment.create({
      data: {
        itemId: w.itemId,
        contributorOrganizationId: w.org.id,
        acceptedQuantity: '20',
      },
    });
    const mission = await prisma.mission.create({
      data: { commitmentId: commitment.id },
    });
    const invited = await prisma.eventParticipation.create({
      data: {
        eventId: w.fire.id,
        organizationId: w.other.id,
        invitedById: w.lead.accountId,
        role: 'PARTICIPANT',
      },
    });

    await action(
      w.lead,
      'Offer a mission to a volunteer',
      `/organizations/${w.org.id}/missions/${mission.id}/volunteers`,
      { agoMinutes: 6 },
    );
    await action(w.lead, 'Cancel a mission', `/missions/${mission.id}/cancel`, {
      agoMinutes: 5,
      status: 'FAILED',
    });
    await action(
      w.lead,
      'Update a request',
      `/requests/${w.requestId}/urgency/override`,
      { agoMinutes: 4 },
    );
    await action(
      w.lead,
      'Invite an organization to take part',
      `/events/${w.fire.id}/participants`,
      { agoMinutes: 3 },
    );
    await action(
      w.outsider,
      'Accept an invitation',
      `/organizations/${w.other.id}/participations/${invited.id}/accept`,
      { agoMinutes: 3 },
    );
    await action(
      w.lead,
      'Change a member',
      `/organizations/${w.org.id}/members/${w.inventory.id}`,
      { agoMinutes: 2, method: 'PATCH' },
    );
    await action(w.lead, 'Add stock', `/organizations/${w.org.id}/inventory`, {
      agoMinutes: 1,
    });

    const all = await history(w.lead).expect(200);
    expect(
      (all.body.items as Row[]).map((row) => [row.title, row.event?.title]),
    ).toEqual([
      ['Add stock', undefined],
      ['Change a member', undefined],
      ['Invite an organization to take part', 'Simulated fire relief'],
      ['Update a request', 'Simulated flood relief'],
      ['Cancel a mission', 'Simulated flood relief'],
      ['Offer a mission to a volunteer', 'Simulated flood relief'],
    ]);
    expect(all.body.groups).toEqual([
      { event: null, count: 2 },
      { event: { id: w.fire.id, title: 'Simulated fire relief' }, count: 1 },
      { event: { id: w.flood.id, title: 'Simulated flood relief' }, count: 3 },
    ]);
    // A record is linked only for a change that went through.
    const [offered, cancelled] = [
      all.body.items[5],
      all.body.items[4],
    ] as Row[];
    expect(offered.record).toEqual({
      kind: 'MISSION',
      id: mission.id,
      eventId: w.flood.id,
    });
    expect(cancelled).toMatchObject({ outcome: 'FAILED', record: null });

    const flood = await history(w.lead, `?eventId=${w.flood.id}`).expect(200);
    expect(flood.body.total).toBe(3);
    // The filter still offers every event.
    expect(flood.body.groups).toHaveLength(3);
    const general = await history(w.lead, '?general=true').expect(200);
    expect(titles(general)).toEqual(['Add stock', 'Change a member']);
    await history(w.lead, `?general=true&eventId=${w.flood.id}`).expect(400);

    // The other organization's acceptance is theirs, under the same event.
    const theirs = await history(w.outsider).expect(200);
    expect(theirs.body.groups).toEqual([
      { event: { id: w.fire.id, title: 'Simulated fire relief' }, count: 1 },
    ]);
  });

  it('pages newest first and filters by how the change was approved', async () => {
    const w = await world();
    for (let i = 1; i <= 5; i++)
      await action(
        w.lead,
        `Change ${i}`,
        `/organizations/${w.org.id}/inventory`,
        { agoMinutes: i, nudge: i % 2 === 1 },
      );

    const first = await history(w.lead, '?limit=2').expect(200);
    expect(titles(first)).toEqual(['Change 1', 'Change 2']);
    expect(first.body).toMatchObject({ total: 5, limit: 2, offset: 0 });
    const last = await history(w.lead, '?limit=2&offset=4').expect(200);
    expect(titles(last)).toEqual(['Change 5']);
    expect(last.body.groups).toEqual([{ event: null, count: 5 }]);

    const chat = await history(w.lead, '?source=CHAT').expect(200);
    expect(titles(chat)).toEqual(['Change 2', 'Change 4']);
    expect(chat.body.groups).toEqual([{ event: null, count: 2 }]);
    const nudges = await history(w.lead, '?source=NUDGE').expect(200);
    expect(nudges.body.total).toBe(3);

    await history(w.lead, '?limit=0').expect(400);
    await history(w.lead, '?source=OTHER').expect(400);
  });

  it('is for coordinators and admins of an organization; the system admin sees only what admins approved', async () => {
    const w = await world();
    await action(w.lead, 'Add stock', `/organizations/${w.org.id}/inventory`);
    await bootstrapAdmin(app).expect(201);
    const signedIn = await login(app, testAdmin);
    const account = await prisma.account.findUniqueOrThrow({
      where: { email: testAdmin.email },
    });
    const admin: Person = { ...signedIn, accountId: account.id };
    const made = await action(admin, 'Create an event', '/admin/events', {
      agoMinutes: 2,
    });
    await prisma.activityLog.create({
      data: {
        actorId: admin.accountId,
        action: 'EVENT_CREATED',
        subjectType: 'Event',
        subjectId: w.fire.id,
        correlationId: made.id,
      },
    });
    await action(
      admin,
      'Approve an organization',
      `/admin/organizations/${w.org.id}/approve`,
    );
    // An admin route approved by somebody who is not an admin belongs in nobody's history.
    await action(
      w.lead,
      'Suspend an account',
      `/admin/accounts/${w.staff.accountId}/suspend`,
    );

    await http().get(`${API}/agent/actions`).expect(401);
    await history(w.staff).expect(403);
    await history(w.stranger).expect(403);
    expect(titles(await history(w.lead).expect(200))).toEqual(['Add stock']);

    const platform = await history(admin).expect(200);
    expect(
      (platform.body.items as Row[]).map((row) => [
        row.title,
        row.event?.title ?? null,
      ]),
    ).toEqual([
      ['Approve an organization', null],
      ['Create an event', 'Simulated fire relief'],
    ]);
  });

  it('never shows a change that was not approved or may still run, and never calls one done that was not', async () => {
    const w = await world();
    const path = `/organizations/${w.org.id}/inventory`;
    await action(w.lead, 'Waiting for an answer', path, {
      status: 'PENDING',
      nudge: false,
    });
    await action(w.lead, 'Cancelled by the user', path, {
      status: 'CANCELLED',
      nudge: false,
    });
    await action(w.lead, 'Approved, about to run', path, {
      status: 'CONFIRMED',
    });
    await action(w.lead, 'Timed out unanswered', path, { status: 'EXPIRED' });
    await action(w.lead, 'Withdrawn after approval', path, {
      status: 'CANCELLED',
      agoMinutes: 5,
    });
    await action(w.lead, 'Approved, never used', path, {
      status: 'CONFIRMED',
      expired: true,
      agoMinutes: 40,
    });
    await action(w.lead, 'Sent, outcome unknown', path, {
      status: 'CONFIRMED',
      used: true,
      agoMinutes: 30,
    });
    await action(w.lead, 'Refused', path, { status: 'FAILED', agoMinutes: 20 });
    await action(w.lead, 'Went through', path, { agoMinutes: 10 });

    const res = await history(w.lead).expect(200);
    expect(
      (res.body.items as Row[]).map((row) => [row.title, row.outcome]),
    ).toEqual([
      ['Withdrawn after approval', 'NOT_RUN'],
      ['Went through', 'DONE'],
      ['Refused', 'FAILED'],
      ['Sent, outcome unknown', 'UNKNOWN'],
      ['Approved, never used', 'NOT_RUN'],
    ]);
  });

  it('links an approved nudge to the mission it really made, and tells an approved suggestion once', async () => {
    const w = await world();

    // A nudge, as the copilot runs it: an approved action, used once through the gate with a delegated token.
    const thread = await prisma.copilotThread.create({
      data: { accountId: w.lead.accountId, title: NUDGE_THREAD_TITLE },
    });
    const session = await prisma.authSession.findFirstOrThrow({
      where: { accountId: w.lead.accountId },
    });
    const token = app.get(DelegationService).mint({
      sessionId: session.id,
      accountId: w.lead.accountId,
      threadId: thread.id,
    });
    const path = `/organizations/${w.org.id}/events/${w.flood.id}/assignments`;
    const body = {
      stockContributionId: w.stock.id,
      itemId: w.itemId,
      quantity: '20',
    };
    const approved = await prisma.pendingAction.create({
      data: {
        threadId: thread.id,
        accountId: w.lead.accountId,
        tool: 'propose_allocation',
        method: 'POST',
        path,
        body,
        bodyHash: bodyHash(body),
        summary: {
          title: 'Commit your stock to a request item',
          fields: [{ label: 'Quantity', value: '20 pack' }],
        },
        status: 'CONFIRMED',
        decidedAt: new Date(),
        expiresAt: new Date(Date.now() + 15 * MINUTE),
      },
    });
    const delegated = (target: string, payload: object) =>
      http()
        .post(`${API}${target}`)
        .set('Authorization', `Delegated ${token}`)
        .set('X-Copilot-Action', approved.id)
        .send(payload);
    await delegated(path, body).expect(201);
    await delegated(`/copilot/actions/${approved.id}/result`, {
      status: 'EXECUTED',
    }).expect(204);
    const mission = await prisma.mission.findFirstOrThrow();

    // A suggestion, approved on its page, and another approved through a chat card.
    const suggest = (quantity: string) =>
      http()
        .post(`${API}/internal/agent/recommendations`)
        .set('Authorization', service())
        .send({
          type: 'RESOURCE_MATCH',
          eventId: w.flood.id,
          itemId: w.itemId,
          reviewerOrganizationId: w.org.id,
          ruleVersion: 'match-v1',
          safeInputSnapshot: {},
          proposedAction: {
            portions: [
              { stockContributionId: w.stock.id, itemId: w.itemId, quantity },
            ],
          },
          explanation: 'Same place.',
        })
        .expect(201);
    const suggestion = await suggest('15');
    await asUser(
      'post',
      `/recommendations/${suggestion.body.id}/approve`,
      w.lead,
      { reason: 'Closest stock' },
    ).expect(200);
    await action(
      w.lead,
      'Approve a suggestion',
      `/recommendations/${suggestion.body.id}/approve`,
      { nudge: false },
    );

    const res = await history(w.lead).expect(200);
    const rows = res.body.items as Row[];
    // The chat card that approved the suggestion is not a second row.
    expect(rows.map((row) => [row.source, row.title, row.outcome])).toEqual([
      ['SUGGESTION', 'Propose stock for a request item', 'DONE'],
      ['NUDGE', 'Commit your stock to a request item', 'DONE'],
    ]);
    expect(rows[1]).toMatchObject({
      id: approved.id,
      event: { id: w.flood.id },
      record: { kind: 'MISSION', id: mission.id, eventId: w.flood.id },
    });
    expect(res.body.items[0]).toMatchObject({
      id: suggestion.body.id,
      event: { id: w.flood.id },
      fields: [
        { label: 'Request', value: 'Food' },
        { label: 'Item', value: 'Food packs' },
        { label: 'Proposed', value: '15 pack in 1 portion' },
        { label: 'Reason given', value: 'Closest stock' },
      ],
      approvedBy: { id: w.lead.accountId, displayName: 'lead' },
      record: { kind: 'MISSION', eventId: w.flood.id },
    });
    expect(res.body.groups).toEqual([
      { event: { id: w.flood.id, title: 'Simulated flood relief' }, count: 2 },
    ]);
    expect(
      (await history(w.lead, '?source=SUGGESTION').expect(200)).body.total,
    ).toBe(1);
    // Another organization sees none of it.
    expect((await history(w.outsider).expect(200)).body.total).toBe(0);
  });
});
