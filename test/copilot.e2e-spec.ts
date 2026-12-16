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
  // Proactive nudges (2026-12-16): what the stub was asked, and what it answers next.
  const nudgeCalls: any[] = [];
  const fillCalls: any[] = [];
  const matchCalls: any[] = [];
  const executions: any[] = [];
  const DONE =
    'event: done\ndata: {"text":"Appeal filed.","links":[{"label":"Open appeals","href":"/appeals"},{"label":"Elsewhere","href":"//evil.example"}],"kind":"file-appeal"}\n\n';
  let nextNudge: unknown = null;
  let executeFails = false;
  // Stands in for the agents service running an accepted nudge; a test replaces it to make the delegated calls.
  let execute: (run: any) => Promise<string> = async () => DONE;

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
        const body = JSON.parse(raw);
        const json = (answer: unknown) => {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify(answer));
        };
        if (req.url === '/v1/nudges') {
          nudgeCalls.push(body);
          if (nextNudge === 'down') return void res.writeHead(500).end();
          return json({ nudge: nextNudge });
        }
        if (req.url === '/v1/nudges/fill') {
          fillCalls.push(body);
          return json({
            values: { title: 'Rice for 40 families', items: [{ unit: 'kg' }] },
            note: 'Check the quantity.',
          });
        }
        if (req.url === '/v1/matches') {
          matchCalls.push(body);
          return void res.writeHead(204).end();
        }
        if (req.url === '/v1/nudges/execute') {
          executions.push(body);
          if (executeFails) return void res.writeHead(500).end();
          res.writeHead(200, { 'content-type': 'text/event-stream' });
          res.write('event: progress\ndata: {"text":"Filing…"}\n\n');
          return void execute(body).then(
            (end) => res.end(end),
            () => res.destroy(),
          );
        }
        turns.push(body);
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
    nudgeCalls.length = fillCalls.length = matchCalls.length = 0;
    executions.length = 0;
    nextNudge = null;
    executeFails = false;
    execute = async () => DONE;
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
    // A chat that was opened but never spoken in is not listed.
    const unused = await asUser('post', '/copilot/threads', me).expect(201);
    const threads = await asUser('get', '/copilot/threads', me).expect(200);
    expect(threads.body.items[0].title).toBe('I need water filters');
    expect(
      threads.body.items.map((t: { id: string }) => t.id),
    ).not.toContain(unused.body.id);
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

  describe('nudges', () => {
    const page = {
      path: '/appeals/new',
      view: 'New appeal',
      entities: [],
      form: { name: 'new-appeal', fields: ['title', 'items'], filled: [] },
    };
    const signal = (who: Person, extra: object = {}) =>
      asUser('post', '/copilot/signals', who, {
        trigger: 'form',
        pageContext: page,
        ...extra,
      });
    const answer = (who: Person, id: string, body: object) =>
      asUser('post', `/copilot/nudges/${id}/answer`, who, body);
    const step = {
      tool: 'create_appeal',
      method: 'POST',
      path: '/appeals',
      body: appeal,
      title: 'File an appeal',
      fields: [{ label: 'Title', value: 'Water filters' }],
    };
    const nudge = (proposal: object, extra: object = {}) => ({
      kind: 'file-appeal',
      key: 'file-appeal:water-filters',
      ask: 'File the water filter appeal now?',
      accept: 'Do it',
      fields: [{ label: 'Item', value: 'Filters' }],
      proposal,
      ...extra,
    });
    const server = (actions: object[] = [step]) =>
      nudge({ type: 'server', actions, recheck: { title: 'Water filters' } });
    const offer = async (who: Person, proposal: unknown) => {
      nextNudge = proposal;
      const res = await signal(who).expect(200);
      return res.body.nudge.id as string;
    };

    it('offers what to show and keeps the prepared steps to itself', async () => {
      const me = await person('me');
      nextNudge = server();
      const res = await signal(me, { muted: ['other:1'] }).expect(200);
      expect(res.body.nudge).toEqual({
        id: expect.any(String),
        kind: 'file-appeal',
        key: 'file-appeal:water-filters',
        ask: 'File the water filter appeal now?',
        accept: 'Do it',
        fields: [{ label: 'Item', value: 'Filters' }],
        proposal: { type: 'server', steps: 1 },
      });
      expect(res.text).not.toContain('/appeals"');
      expect(res.text).not.toContain('recheck');
      // The agents get the signal as sent, who it is about, and a token.
      expect(nudgeCalls.at(-1)).toEqual({
        accountId: me.accountId,
        platformRole: 'MEMBER',
        delegatedToken: expect.any(String),
        signal: { trigger: 'form', pageContext: page, muted: ['other:1'] },
      });

      // Nothing to offer is a plain null; a screen or fill proposal goes to the browser whole.
      nextNudge = null;
      await signal(me)
        .expect(200)
        .expect((r) => expect(r.body).toEqual({ nudge: null }));
      const screen = {
        type: 'screen',
        action: { do: 'navigate', href: '/missions/abc' },
      };
      nextNudge = nudge(screen);
      await signal(me)
        .expect(200)
        .expect((r) => expect(r.body.nudge.proposal).toEqual(screen));

      // The agents failing is a 503, so the browser stays quiet.
      nextNudge = 'down';
      await signal(me).expect(503);

      // A malformed signal is refused, and so is a delegated token: only the user's browser signals.
      await signal(me, { trigger: 'view', live: { resource: 'x', id: me.accountId } }).expect(400);
      await signal(me, { pageContext: { ...page, form: { name: 'f', values: { a: 1 } } } }).expect(400);
      await asCopilot('post', '/copilot/signals', nudgeCalls.at(-1).delegatedToken, {
        trigger: 'view',
        pageContext: page,
      }).expect(403);

      // A turn takes the wider page context too.
      const thread = await asUser('post', '/copilot/threads', me).expect(201);
      await asUser('post', `/copilot/threads/${thread.body.id}/turns`, me, {
        message: 'Help me fill this',
        pageContext: { ...page, dialog: 'new-appeal' },
      }).expect(200);
      expect(turns.at(-1)!.pageContext).toEqual({ ...page, dialog: 'new-appeal' });
    });

    it('drops a nudge that proposes a change outside the allow-list, or is not what the browser may show', async () => {
      const me = await person('me');
      const id = '019a0000-0000-7000-8000-0000000000e1';
      const dropped: unknown[] = [
        server([{ ...step, path: '/wallets/me/off-ramp', body: { tokenAmount: '5' } }]),
        // One bad step drops the whole nudge.
        server([step, { ...step, method: 'DELETE' }]),
        // Never money, never an upload.
        server([{ ...step, path: `/requests/${id}/items/${id}/donations` }]),
        server([{ ...step, method: 'PUT', path: '/auth/me/avatar' }]),
        server([]),
        nudge({ type: 'screen', action: { do: 'navigate', href: '//evil.example/x' } }),
        nudge({ type: 'screen', action: { do: 'navigate', href: '/\\evil.example' } }),
        nudge({ type: 'screen', action: { do: 'navigate', href: 'https://evil.example' } }),
        { ...server(), ask: 'x'.repeat(91) },
        { ...server(), accept: 'x'.repeat(21) },
        nudge({ type: 'something-else' }),
      ];
      for (const proposal of dropped) {
        nextNudge = proposal;
        await signal(me)
          .expect(200)
          .expect((r) => expect(r.body).toEqual({ nudge: null }));
      }
      // One the user dismissed is never offered again.
      nextNudge = server();
      await signal(me, { muted: ['file-appeal:water-filters'] })
        .expect(200)
        .expect((r) => expect(r.body).toEqual({ nudge: null }));
      await signal(me)
        .expect(200)
        .expect((r) => expect(r.body.nudge).not.toBeNull());
    });

    it('takes at most 20 signals a minute from one account', async () => {
      const me = await person('me');
      const other = await person('other');
      for (let i = 0; i < 20; i++) await signal(me).expect(200);
      await signal(me).expect(429);
      expect(nudgeCalls).toHaveLength(20);
      await signal(other).expect(200);
    });

    it('is answered once, and only by the account it was offered to', async () => {
      const me = await person('me');
      const other = await person('other');
      const id = await offer(me, server());

      await answer(other, id, { decision: 'accept' }).expect(409);
      await answer(me, id, { decision: 'maybe' }).expect(400);
      await answer(me, id, { decision: 'decline' }).expect(204);
      await answer(me, id, { decision: 'decline' }).expect(409);
      await answer(me, id, { decision: 'accept' }).expect(409);
      await answer(me, '019a0000-0000-7000-8000-0000000000e1', {
        decision: 'accept',
      }).expect(409);
      // Declined: nothing was prepared or run.
      await expect(prisma.pendingAction.count()).resolves.toBe(0);
      expect(executions).toHaveLength(0);
    });

    it('runs an accepted nudge as confirmed actions: each step once, exactly as stored, and never with the read-only token', async () => {
      const me = await person('me');
      const id = await offer(me, server());
      const readOnly = nudgeCalls.at(-1).delegatedToken as string;

      // The signal's token reads, and writes nothing: not a plain write, not copilot bookkeeping.
      const thread = await asUser('post', '/copilot/threads', me).expect(201);
      await asCopilot('get', '/auth/me', readOnly).expect(200);
      await asCopilot('post', '/appeals', readOnly, appeal).expect(403);
      await asCopilot('post', `/copilot/threads/${thread.body.id}/actions`, readOnly, card()).expect(403);
      await asCopilot('post', '/notifications/read-all', readOnly).expect(403);

      const seen: Record<string, unknown> = {};
      execute = async (run) => {
        const [first] = run.actions;
        seen.stored = await prisma.pendingAction.findUniqueOrThrow({
          where: { id: first.id },
        });
        const call = (token: string, body: object) =>
          asCopilot('post', first.path, token, body, first.id).then((r) => r.status);
        // Not with the read-only token, not with another body; then once.
        seen.readOnly = await call(readOnly, first.body);
        seen.changed = await call(run.delegatedToken, { ...first.body, title: 'Something else' });
        seen.made = await call(run.delegatedToken, first.body);
        seen.replayed = await call(run.delegatedToken, first.body);
        seen.reported = (
          await asCopilot('post', `/copilot/actions/${first.id}/result`, run.delegatedToken, {
            status: 'EXECUTED',
          })
        ).status;
        return DONE;
      };
      const res = await answer(me, id, { decision: 'accept' }).expect(200);
      expect(res.headers['content-type']).toContain('text/event-stream');
      expect(res.headers['cache-control']).toBe('no-store, no-transform');
      expect(res.text.indexOf('event: progress')).toBeLessThan(res.text.indexOf('event: done'));
      expect(res.text).toContain('Appeal filed.');

      // What the agents were asked to run: the stored steps by id, in the user's nudge thread.
      const run = executions.at(-1);
      expect(run).toEqual({
        threadId: expect.any(String),
        accountId: me.accountId,
        platformRole: 'MEMBER',
        delegatedToken: expect.any(String),
        kind: 'file-appeal',
        actions: [{ id: expect.any(String), method: 'POST', path: '/appeals', body: appeal }],
        recheck: { title: 'Water filters' },
      });
      // The tap was the approval: the action was already CONFIRMED when the agents got it.
      expect(seen.stored).toMatchObject({
        threadId: run.threadId,
        accountId: me.accountId,
        status: 'CONFIRMED',
        decidedAt: expect.any(Date),
        consumedAt: null,
        tool: 'create_appeal',
        summary: { title: 'File an appeal', fields: [{ label: 'Title', value: 'Water filters' }] },
      });
      expect(seen).toMatchObject({ readOnly: 403, changed: 403, made: 201, replayed: 403, reported: 204 });
      await expect(prisma.aidRequest.count()).resolves.toBe(1);
      await expect(
        prisma.pendingAction.findUniqueOrThrow({ where: { id: run.actions[0].id } }),
      ).resolves.toMatchObject({ status: 'EXECUTED', consumedAt: expect.any(Date) });
      // The write is logged under the action the user approved.
      await expect(
        prisma.activityLog.findMany({ where: { correlationId: run.actions[0].id } }),
      ).resolves.toMatchObject(expect.arrayContaining([expect.objectContaining({ action: 'AID_REQUEST_CREATED', actorId: me.accountId })]));

      // Kept in the account's own nudge thread, which the next accepted nudge reuses.
      const threads = await asUser('get', '/copilot/threads', me).expect(200);
      expect(threads.body.items.map((t: { id: string; title: string }) => [t.id, t.title])).toContainEqual([
        run.threadId,
        'Sirius · on the go',
      ]);
      const messages = await asUser('get', `/copilot/threads/${run.threadId}/messages`, me).expect(200);
      expect(messages.body.items).toMatchObject([
        {
          role: 'USER',
          content: 'Approved: File the water filter appeal now?',
          parts: [{ type: 'nudge-answer', kind: 'file-appeal', actionIds: [run.actions[0].id] }],
        },
        {
          role: 'ASSISTANT',
          content: 'Appeal filed.',
          // Only a same-site link is kept.
          parts: [{ type: 'nudge-result', links: [{ label: 'Open appeals', href: '/appeals' }] }],
        },
      ]);

      // A run that ends in an error, having made no call: its steps are withdrawn with it.
      execute = async () => 'event: error\ndata: {"message":"That appeal is already filed."}\n\n';
      const again = await answer(me, await offer(me, server([step, step])), { decision: 'accept' }).expect(200);
      expect(again.text).toContain('event: error');
      expect(executions.at(-1).threadId).toBe(run.threadId);
      await expect(
        prisma.pendingAction.groupBy({ by: ['status'], _count: true, orderBy: { status: 'asc' } }),
      ).resolves.toMatchObject([
        { status: 'CANCELLED', _count: 2 },
        { status: 'EXECUTED', _count: 1 },
      ]);
      await expect(prisma.copilotMessage.findFirst({ where: { threadId: run.threadId }, orderBy: { createdAt: 'desc' } })).resolves.toMatchObject({
        role: 'ASSISTANT',
        content: 'That appeal is already filed.',
      });
    });

    it('answers 503 and withdraws the approval when the agents cannot be reached to run it', async () => {
      const me = await person('me');
      const id = await offer(me, server());
      executeFails = true;
      await answer(me, id, { decision: 'accept' }).expect(503);
      await expect(prisma.pendingAction.findMany()).resolves.toMatchObject([{ status: 'CANCELLED', consumedAt: null }]);
      await expect(prisma.aidRequest.count()).resolves.toBe(0);
      // The nudge was answered all the same.
      await answer(me, id, { decision: 'accept' }).expect(409);
    });

    it('fills the form on screen from the agents and saves nothing', async () => {
      const me = await person('me');
      const fill = nudge({ type: 'fill', form: 'new-appeal' }, { kind: 'fill-request-items' });
      const values = { title: 'Rice', items: [] };

      // Too much of the form is refused outright; another form's values use the nudge up.
      let id = await offer(me, fill);
      await answer(me, id, {
        decision: 'accept',
        form: { name: 'new-appeal', values: { title: 'x'.repeat(4001) } },
      }).expect(400);
      await answer(me, id, { decision: 'accept', form: { name: 'stock', values } }).expect(400);
      await answer(me, id, { decision: 'accept', form: { name: 'new-appeal', values } }).expect(409);

      id = await offer(me, fill);
      const res = await answer(me, id, { decision: 'accept', form: { name: 'new-appeal', values } }).expect(200);
      expect(res.headers['cache-control']).toBe('no-store, no-transform');
      expect(res.text).toBe(
        'event: fill\ndata: {"form":"new-appeal","values":{"title":"Rice for 40 families","items":[{"unit":"kg"}]},"note":"Check the quantity."}\n\n' +
          'event: done\ndata: {"text":"Check the quantity.","kind":"fill-request-items"}\n\n',
      );
      expect(fillCalls.at(-1)).toEqual({
        accountId: me.accountId,
        platformRole: 'MEMBER',
        delegatedToken: expect.any(String),
        kind: 'fill-request-items',
        form: { name: 'new-appeal', fields: ['title', 'items'], values },
        pageContext: page,
      });
      // Its token only reads, and nothing was prepared.
      await asCopilot('post', '/appeals', fillCalls.at(-1).delegatedToken, appeal).expect(403);
      await expect(prisma.pendingAction.count()).resolves.toBe(0);
      await expect(prisma.copilotThread.count()).resolves.toBe(0);

      // A screen nudge is the browser's to carry out; answering it here only ends it.
      id = await offer(me, nudge({ type: 'screen', action: { do: 'open-dialog', dialog: 'complete-mission', params: {} } }));
      const screen = await answer(me, id, { decision: 'accept' }).expect(200);
      expect(screen.text).toBe('event: done\ndata: {"text":"Done.","kind":"file-appeal"}\n\n');
    });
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

    const suggest = (
      w: Awaited<ReturnType<typeof world>>,
      quantity: string,
      extra: object = {},
    ) =>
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
          ...extra,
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

    it('refreshes a reviewer’s suggestions through the agents, then marks what no longer holds STALE', async () => {
      const w = await world();
      const outsider = await person('outsider');
      const rec = await suggest(w, '60');
      await prisma.eventStockContribution.update({
        where: { id: w.stock.id },
        data: { remainingQuantity: '10' },
      });

      // Only someone who may list suggestions may refresh them.
      await asUser('post', '/recommendations/refresh', outsider).expect(403);
      await asUser('post', '/recommendations/refresh', w.leadCoordinator, {
        eventId: 'x',
      }).expect(400);
      expect(matchCalls).toHaveLength(0);

      await asUser('post', '/recommendations/refresh', w.leadCoordinator, {
        eventId: w.event.id,
      }).expect(204);
      expect(matchCalls).toEqual([
        {
          accountId: w.leadCoordinator.accountId,
          platformRole: 'MEMBER',
          delegatedToken: expect.any(String),
          eventId: w.event.id,
        },
      ]);
      await expect(
        prisma.agentRecommendation.findUniqueOrThrow({
          where: { id: rec.body.id },
        }),
      ).resolves.toMatchObject({ status: 'STALE' });
      // The agents read as the reviewer, and can write nothing with that token.
      const token = matchCalls[0].delegatedToken as string;
      await asCopilot('get', '/recommendations', token).expect(200);
      await asCopilot('post', '/appeals', token, appeal).expect(403);
      await asCopilot('post', '/recommendations/refresh', token).expect(403);

      await asUser('post', '/recommendations/refresh', w.staff).expect(204);
      expect(matchCalls.at(-1)).not.toHaveProperty('eventId');
    });

    it('sweeps stale suggestions for the agents service only', async () => {
      const w = await world();
      const rec = await suggest(w, '60');
      await prisma.eventStockContribution.update({
        where: { id: w.stock.id },
        data: { remainingQuantity: '10' },
      });
      const sweep = `${API}/internal/agent/recommendations/sweep`;

      await http().post(sweep).expect(401);
      await asUser('post', '/internal/agent/recommendations/sweep', w.leadCoordinator).expect(401);
      await http().post(sweep).set('Authorization', 'Service wrong').expect(401);
      await expect(
        prisma.agentRecommendation.findUniqueOrThrow({ where: { id: rec.body.id } }),
      ).resolves.toMatchObject({ status: 'PENDING' });

      await http().post(sweep).set('Authorization', serviceAuth()).expect(204);
      await expect(
        prisma.agentRecommendation.findUniqueOrThrow({ where: { id: rec.body.id } }),
      ).resolves.toMatchObject({ status: 'STALE', staleReason: expect.any(String) });
    });

    it('records a suggestion without a notice when the agents ask for none', async () => {
      const w = await world();
      const quiet = await suggest(w, '60', { announce: false });
      expect(quiet.body).not.toHaveProperty('announce');
      await expect(prisma.notification.count({ where: { type: 'RECOMMENDATION_READY' } })).resolves.toBe(0);

      // By default a new one is announced, as before.
      await prisma.agentRecommendation.update({ where: { id: quiet.body.id }, data: { status: 'REJECTED' } });
      await suggest(w, '60');
      await expect(prisma.notification.count({ where: { type: 'RECOMMENDATION_READY' } })).resolves.toBe(1);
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
