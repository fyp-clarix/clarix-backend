import type { INestApplication } from '@nestjs/common';
import { createServer, type Server } from 'node:http';
import sharp from 'sharp';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import type { MembershipRole } from '../src/generated/prisma/enums.js';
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

// The multi-agent foundation (2026-12-01): the agents service's own credential, the copilot's delegated token
// (reads, its own bookkeeping, and only confirmed writes), and agent recommendations decided by people.
describe('Copilot and agents (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let stub: Server;
  const turns: {
    delegatedToken: string;
    message: string | null;
    action: unknown;
    pageContext: unknown;
  }[] = [];
  let slowTurn = false;
  const serviceAuth = () => `Service ${process.env.AGENT_SERVICE_TOKEN}`;

  beforeAll(async () => {
    app = await createTestApp();
    // Listening, so an attachment action's upload can reach this API (the backend calls itself).
    await app.listen(0, '127.0.0.1');
    prisma = app.get(PrismaService);
    // A stand-in for clarix-agents: checks the backend's credential, keeps the turn, streams a short reply.
    stub = createServer((req, res) => {
      if (req.headers.authorization !== serviceAuth())
        return void res.writeHead(401).end();
      let raw = '';
      req.on('data', (c) => (raw += c));
      req.on('end', () => {
        turns.push(JSON.parse(raw));
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        res.write('event: progress\ndata: {"text":"Thinking…"}\n\n');
        res.write('event: token\ndata: {"text":"Hello"}\n\n');
        // A slow turn, so a test can close the page while it runs.
        setTimeout(
          () =>
            res.end(
              'event: final\ndata: {"content":"Hello there","parts":[]}\n\n',
            ),
          slowTurn ? 300 : 0,
        );
      });
    });
    await new Promise<void>((resolve) =>
      stub.listen(
        Number(new URL(process.env.AGENTS_URL!).port),
        '127.0.0.1',
        resolve,
      ),
    );
  });

  beforeEach(async () => {
    await resetDatabase(app);
    turns.length = 0;
    slowTurn = false;
  });

  afterAll(async () => {
    await app.close();
    await new Promise((resolve) => stub.close(resolve));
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
  const asCopilot = (
    method: 'get' | 'post',
    path: string,
    token: string,
    body?: object,
    actionId?: string,
  ) => {
    const req = http()
      [method](`${API}${path}`)
      .set('Authorization', `Delegated ${token}`);
    if (actionId) req.set('X-Copilot-Action', actionId);
    return method === 'get' ? req : req.send(body ?? {});
  };

  /** A thread with one turn, so the stub has received a delegated token for it. */
  async function conversation(who: Person) {
    const thread = await asUser('post', '/copilot/threads', who).expect(201);
    const reply = await asUser(
      'post',
      `/copilot/threads/${thread.body.id}/turns`,
      who,
      { message: 'I need water filters' },
    ).expect(200);
    expect(reply.text).toContain('event: final');
    expect(reply.text.indexOf('event: progress')).toBeLessThan(
      reply.text.indexOf('event: token'),
    );
    return {
      threadId: thread.body.id as string,
      token: turns.at(-1)!.delegatedToken,
    };
  }

  const appeal = {
    title: 'Water filters',
    description: 'Synthetic appeal.',
    locationId: seeded.bukitJalil,
    items: [
      {
        categoryId: MONETARY,
        description: 'Filters',
        targetQuantity: '3',
        unit: 'TRNSK',
      },
    ],
  };
  const card = (body: object = appeal) => ({
    tool: 'create_appeal',
    method: 'POST',
    path: '/appeals',
    body,
    summary: {
      title: 'File an appeal',
      fields: [{ label: 'Title', value: 'Water filters' }],
    },
  });

  it('streams a turn from the agents service and stores both sides of it', async () => {
    const me = await person('me');
    const { threadId } = await conversation(me);
    const messages = await asUser(
      'get',
      `/copilot/threads/${threadId}/messages`,
      me,
    ).expect(200);
    expect(
      messages.body.items.map((m: { role: string; content: string }) => [
        m.role,
        m.content,
      ]),
    ).toEqual([
      ['USER', 'I need water filters'],
      ['ASSISTANT', 'Hello there'],
    ]);
    const threads = await asUser('get', '/copilot/threads', me).expect(200);
    expect(threads.body.items[0].title).toBe('I need water filters');
  });

  it('passes the page the user is on to the agents, and refuses a malformed one', async () => {
    const me = await person('me');
    const thread = await asUser('post', '/copilot/threads', me).expect(201);
    const eventId = '019a0000-0000-7000-8000-0000000000e1';
    const pageContext = {
      path: `/organizations/x/workspace/events/${eventId}`,
      view: 'Workdesk › Allocation',
      entities: [{ kind: 'event', id: eventId, label: 'QA Flood' }],
    };
    await asUser('post', `/copilot/threads/${thread.body.id}/turns`, me, {
      message: 'Allocate here',
      pageContext,
    }).expect(200);
    expect(turns.at(-1)!.pageContext).toEqual(pageContext);
    // Without one, the agents get null; a query string or an unknown kind is refused before anything is stored.
    await asUser('post', `/copilot/threads/${thread.body.id}/turns`, me, {
      message: 'Hello',
    }).expect(200);
    expect(turns.at(-1)!.pageContext).toBeNull();
    await asUser('post', `/copilot/threads/${thread.body.id}/turns`, me, {
      message: 'x',
      pageContext: { path: '/events?x=1' },
    }).expect(400);
    await asUser('post', `/copilot/threads/${thread.body.id}/turns`, me, {
      message: 'x',
      pageContext: {
        path: '/events',
        entities: [{ kind: 'wallet', id: eventId, label: 'x' }],
      },
    }).expect(400);
  });

  it('cannot be cancelled: closing the page mid-turn still stores the reply', async () => {
    const me = await person('me');
    const thread = await asUser('post', '/copilot/threads', me).expect(201);
    slowTurn = true;
    const req = asUser('post', `/copilot/threads/${thread.body.id}/turns`, me, {
      message: 'Hi',
    }).timeout(100);
    await expect(req).rejects.toThrow();
    await new Promise((resolve) => setTimeout(resolve, 600));
    const messages = await asUser(
      'get',
      `/copilot/threads/${thread.body.id}/messages`,
      me,
    ).expect(200);
    expect(messages.body.items.map((m: { role: string }) => m.role)).toEqual([
      'USER',
      'ASSISTANT',
    ]);
  });

  it('lets a delegated token read, but write only a change the user confirmed, exactly as shown, once', async () => {
    const me = await person('me');
    const { threadId, token } = await conversation(me);

    await asCopilot('get', '/auth/me', token).expect(200);
    await asCopilot('post', '/appeals', token, appeal).expect(403);

    // Only allow-listed routes can become a card; money moves only as a donation.
    await asCopilot('post', `/copilot/threads/${threadId}/actions`, token, {
      ...card(),
      path: '/wallets/me/off-ramp',
      body: { tokenAmount: '5' },
    }).expect(400);
    const action = await asCopilot(
      'post',
      `/copilot/threads/${threadId}/actions`,
      token,
      card(),
    ).expect(201);
    expect(action.body.status).toBe('PENDING');

    // Not yet confirmed.
    await asCopilot('post', '/appeals', token, appeal, action.body.id).expect(
      403,
    );
    // The user answers the card; a delegated token can never answer it.
    await asCopilot('post', `/copilot/threads/${threadId}/turns`, token, {
      action: { id: action.body.id, decision: 'confirm' },
    }).expect(403);
    await asUser('post', `/copilot/threads/${threadId}/turns`, me, {
      action: { id: action.body.id, decision: 'confirm' },
    }).expect(200);
    expect(turns.at(-1)!.action).toEqual({
      id: action.body.id,
      decision: 'confirm',
    });

    // A different body than the card showed is refused; the shown one runs once.
    await asCopilot(
      'post',
      '/appeals',
      token,
      { ...appeal, title: 'Something else' },
      action.body.id,
    ).expect(403);
    const created = await asCopilot(
      'post',
      '/appeals',
      token,
      appeal,
      action.body.id,
    ).expect(201);
    expect(created.body.title).toBe('Water filters');
    await asCopilot('post', '/appeals', token, appeal, action.body.id).expect(
      403,
    );
    await asCopilot(
      'post',
      `/copilot/actions/${action.body.id}/result`,
      token,
      { status: 'EXECUTED' },
    ).expect(204);
    await asUser('get', `/copilot/actions/${action.body.id}`, me)
      .expect(200)
      .expect((res) => expect(res.body.status).toBe('EXECUTED'));
  });

  it('keeps a delegated token to its own thread, its own user and its session', async () => {
    const me = await person('me');
    const other = await person('other');
    const { token } = await conversation(me);
    const theirs = await asUser('post', '/copilot/threads', other).expect(201);

    await asCopilot(
      'post',
      `/copilot/threads/${theirs.body.id}/actions`,
      token,
      card(),
    ).expect(404);
    await asCopilot(
      'get',
      `/copilot/threads/${theirs.body.id}/messages`,
      token,
    ).expect(404);
    await asCopilot('get', '/auth/me', `${token}x`).expect(401);

    await asUser('post', '/auth/logout', me).expect(204);
    await asCopilot('get', '/auth/me', token).expect(401);
  });

  it('accepts the agents service credential on its internal routes only', async () => {
    const me = await person('me');
    const created = await asUser('post', '/appeals', me, appeal).expect(201);
    const urgency = {
      requestId: created.body.id,
      ruleVersion: 'urgency-v1',
      score: 72.5,
      scoreBreakdown: { needType: 30 },
      safeInputSnapshot: {},
      explanation: 'Funds for water.',
    };

    await http()
      .post(`${API}/internal/agent/urgency`)
      .send(urgency)
      .expect(401);
    await asUser('post', '/internal/agent/urgency', me, urgency).expect(401);
    await http()
      .post(`${API}/internal/agent/urgency`)
      .set('Authorization', 'Service wrong')
      .send(urgency)
      .expect(401);
    await http()
      .post(`${API}/internal/agent/urgency`)
      .set('Authorization', serviceAuth())
      .send(urgency)
      .expect(201);
    await http()
      .get(`${API}/auth/me`)
      .set('Authorization', serviceAuth())
      .expect(403);
    await expect(
      prisma.urgencyAssessment.count({ where: { requestId: created.body.id } }),
    ).resolves.toBe(1);
  });

  describe('recommendations', () => {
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

    // An active event led by Lead Org, which declared 100 food packs; a member asks for 60.
    async function world() {
      const leadCoordinator = await person('lead');
      const staff = await person('staff');
      const member = await person('member');
      const lead = await organization('Lead Org', [
        [leadCoordinator, 'LEAD_COORDINATOR'],
        [staff, 'STAFF'],
      ]);
      const event = await prisma.event.create({
        data: {
          createdById: leadCoordinator.accountId,
          title: 'Simulated flood relief',
          status: 'ACTIVE',
        },
      });
      const participation = await prisma.eventParticipation.create({
        data: {
          eventId: event.id,
          organizationId: lead.id,
          invitedById: leadCoordinator.accountId,
          role: 'LEAD',
          status: 'ACTIVE',
          acceptedAt: new Date(),
        },
      });
      const inventory = await prisma.organizationInventory.create({
        data: {
          organizationId: lead.id,
          categoryId: seeded.food,
          locationId: seeded.bukitJalil,
          name: 'Food pack',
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
      const request_ = await asUser(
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
        leadCoordinator,
        staff,
        lead,
        event,
        stock,
        itemId: request_.body.items[0].id as string,
      };
    }

    const suggest = (w: Awaited<ReturnType<typeof world>>, quantity: string) =>
      http()
        .post(`${API}/internal/agent/recommendations`)
        .set('Authorization', serviceAuth())
        .send({
          type: 'RESOURCE_MATCH',
          eventId: w.event.id,
          itemId: w.itemId,
          reviewerOrganizationId: w.lead.id,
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

    it('lets the lead approve a match into an ordinary proposal; other roles cannot; a second decision is refused', async () => {
      const w = await world();
      const rec = await suggest(w, '60');

      const listed = await asUser(
        'get',
        '/recommendations?status=PENDING',
        w.leadCoordinator,
      ).expect(200);
      expect(listed.body.items.map((r: { id: string }) => r.id)).toEqual([
        rec.body.id,
      ]);
      await asUser('post', `/recommendations/${rec.body.id}/approve`, w.staff, {
        reason: 'Looks right',
      }).expect(403);

      const approved = await asUser(
        'post',
        `/recommendations/${rec.body.id}/approve`,
        w.leadCoordinator,
        { reason: 'Looks right' },
      ).expect(200);
      expect(approved.body).toMatchObject({
        status: 'APPROVED',
        decision: { outcome: 'APPROVED', execution: { status: 'SUCCEEDED' } },
      });
      // The agent made an ordinary proposal, nothing more. The stock here is the lead's own, so it is committed at
      // once, as a proposal made by hand would be (2026-12-14).
      await expect(
        prisma.eventAssignment.findMany({ where: { itemId: w.itemId } }),
      ).resolves.toMatchObject([
        { status: 'OWNER_ACCEPTED', quantity: expect.anything() },
      ]);
      await asUser(
        'post',
        `/recommendations/${rec.body.id}/reject`,
        w.leadCoordinator,
        { reason: 'Changed my mind' },
      ).expect(409);
    });

    it('marks a suggestion STALE and executes nothing when its inputs moved on', async () => {
      const w = await world();
      const rec = await suggest(w, '60');
      await prisma.eventStockContribution.update({
        where: { id: w.stock.id },
        data: { remainingQuantity: '10' },
      });

      await asUser(
        'post',
        `/recommendations/${rec.body.id}/approve`,
        w.leadCoordinator,
        { reason: 'Go' },
      ).expect(409);
      await expect(
        prisma.agentRecommendation.findUniqueOrThrow({
          where: { id: rec.body.id },
        }),
      ).resolves.toMatchObject({ status: 'STALE' });
      await expect(prisma.eventAssignment.count()).resolves.toBe(0);
    });

    it('replaces an agent’s still-pending suggestion for the same item with its newer one', async () => {
      const w = await world();
      const first = await suggest(w, '30');
      await suggest(w, '60');
      await expect(
        prisma.agentRecommendation.findUniqueOrThrow({
          where: { id: first.body.id },
        }),
      ).resolves.toMatchObject({ status: 'STALE' });
    });
  });

  describe('attachments', () => {
    let image: Buffer;
    beforeAll(async () => {
      image = await sharp({
        create: { width: 320, height: 240, channels: 3, background: '#5c6f7a' },
      })
        .png()
        .toBuffer();
    });
    const photo = async () => image;
    const upload = (who: Person, threadId: string) =>
      request(app.getHttpServer())
        .post(`${API}/copilot/threads/${threadId}/attachments`)
        .set('Cookie', who.cookie)
        .set('Origin', ORIGIN)
        .set('X-CSRF-Token', who.csrfToken)
        .attach('file', image, 'photo.png');
    const avatarCard = (attachmentIds: string[]) => ({
      tool: 'set_profile_picture',
      method: 'PUT',
      path: '/auth/me/avatar',
      body: null,
      multipart: true,
      uploadField: 'file',
      attachmentIds,
      summary: { title: 'Set your profile picture', fields: [] },
    });

    it('uploads an attached image only through the backend, exactly as confirmed, once', async () => {
      const me = await person('me');
      const { threadId, token } = await conversation(me);
      const attached = await upload(me, threadId).expect(201);
      expect(attached.body).toMatchObject({ contentType: 'image/webp' });
      await asUser('get', `/copilot/attachments/${attached.body.id}`, me)
        .expect(200)
        .expect('Content-Type', /image\/webp/);

      // A turn carries it; the stored message shows it.
      await asUser('post', `/copilot/threads/${threadId}/turns`, me, {
        message: 'Use this as my picture',
        attachmentIds: [attached.body.id],
      }).expect(200);
      const messages = await asUser(
        'get',
        `/copilot/threads/${threadId}/messages`,
        me,
      ).expect(200);
      expect(messages.body.items.at(-2).parts).toEqual([
        { type: 'attachment', attachmentId: attached.body.id },
      ]);

      // Only upload routes, the right field and count, and images from this conversation.
      await asCopilot('post', `/copilot/threads/${threadId}/actions`, token, {
        ...avatarCard([attached.body.id]),
        method: 'POST',
        path: '/appeals',
      }).expect(400);
      await asCopilot('post', `/copilot/threads/${threadId}/actions`, token, {
        ...avatarCard([attached.body.id]),
        uploadField: 'photos',
      }).expect(400);
      const card = await asCopilot(
        'post',
        `/copilot/threads/${threadId}/actions`,
        token,
        avatarCard([attached.body.id]),
      ).expect(201);
      await asUser('post', `/copilot/threads/${threadId}/turns`, me, {
        action: { id: card.body.id, decision: 'confirm' },
      }).expect(200);

      // The copilot can't upload its own bytes for the confirmed card...
      await request(app.getHttpServer())
        .put(`${API}/auth/me/avatar`)
        .set('Authorization', `Delegated ${token}`)
        .set('X-Copilot-Action', card.body.id)
        .attach('file', await photo(), 'other.png')
        .expect(403);
      // ...only ask the backend to make it from the stored image, once.
      const done = await asCopilot(
        'post',
        `/copilot/actions/${card.body.id}/execute`,
        token,
      ).expect(200);
      expect(done.body.url).toEqual(expect.any(String));
      await expect(
        prisma.account.findUniqueOrThrow({ where: { id: me.accountId } }),
      ).resolves.toMatchObject({ avatarKey: expect.any(String) });
      await asCopilot(
        'post',
        `/copilot/actions/${card.body.id}/execute`,
        token,
      ).expect(409);
    });

    it('keeps attachments to their owner and conversation', async () => {
      const me = await person('me');
      const other = await person('other');
      const { threadId, token } = await conversation(me);
      const theirThread = await asUser(
        'post',
        '/copilot/threads',
        other,
      ).expect(201);
      const theirs = await upload(other, theirThread.body.id).expect(201);
      await upload(me, theirThread.body.id).expect(404);
      await asUser('get', `/copilot/attachments/${theirs.body.id}`, me).expect(
        404,
      );
      await asUser('post', `/copilot/threads/${threadId}/turns`, me, {
        message: 'x',
        attachmentIds: [theirs.body.id],
      }).expect(400);
      await asCopilot(
        'post',
        `/copilot/threads/${threadId}/actions`,
        token,
        avatarCard([theirs.body.id]),
      ).expect(400);
    });
  });
});
