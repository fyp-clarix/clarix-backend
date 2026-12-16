// The seed's stand-in for the agents service (2026-12-16). The copilot keeps its own books (threads, the cards it
// prepared, what the user answered), which only a live agents service writes through the API. The seed writes those
// rows itself, exactly as CopilotService does, and then makes every change the real way: with a delegated token and
// the approved action's id through the action gate, so the backend's rules, its activity log (each entry carrying the
// action as its correlation id) and its notifications all run. Nothing else is written to the database directly.
import { ConfigService } from '@nestjs/config';
import { PrismaPg } from '@prisma/adapter-pg';
import type { Env } from '../config/env.schema.js';
import { bodyHash } from '../features/auth/delegation/copilot-action-gate.js';
import { DelegationService } from '../features/auth/delegation/delegation.service.js';
import { isCopilotWritable, isNudgeWritable } from '../features/copilot/copilot-routes.js';
import { NUDGE_THREAD_TITLE } from '../features/copilot/copilot.service.js';
import { PrismaClient, type Prisma } from '../generated/prisma/client.js';
import { type ApiClient, ApiError, type Session } from './api-client.js';
import type { AppealFacts } from './agent-rules.js';

/** As CopilotService: a card or an approved nudge step is good for fifteen minutes. */
const ACTION_TTL_MS = 15 * 60 * 1000;

/** One change the copilot prepared: the call, and the card the user sees before approving it. */
export type Step = {
  tool: string;
  method: 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  path: string;
  body?: Record<string, unknown>;
  title: string;
  fields: [label: string, value: string][];
  warning?: string;
};

export type Sent<T> = { ok: true; body: T } | { ok: false; reason: string };
type Link = { label: string; href: string };

const summary = (step: Step) => ({
  title: step.title,
  fields: step.fields.map(([label, value]) => ({ label, value })),
  ...(step.warning && { warning: step.warning }),
});

export class SiriusDesk {
  private constructor(
    private readonly api: ApiClient,
    private readonly prisma: PrismaClient,
    private readonly delegation: DelegationService,
    private readonly serviceToken: string,
  ) {}

  /**
   * Null when this environment has no agents credentials (the chapter is then skipped). Refuses a DATABASE_URL that
   * is not the database behind the API being driven, by looking for an account that API just signed in.
   */
  static async open(api: ApiClient, known: Session): Promise<SiriusDesk | null> {
    const { AGENT_SERVICE_TOKEN: serviceToken, AGENT_DELEGATION_SECRET: secret, DATABASE_URL: connectionString } = process.env;
    if (!serviceToken || !secret || !connectionString) return null;
    // One connection, kept for the whole chapter: a hosted pooler allows few clients and the running API holds most.
    const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString, max: 1, idleTimeoutMillis: 0 }) });
    let found: { id: string } | null = null;
    for (let attempt = 1; ; attempt++) {
      try {
        found = await prisma.account.findUnique({ where: { id: known.accountId }, select: { id: true } });
        break;
      } catch (error) {
        // The pooler is full for the moment (the API and the agents service are busy with what was just seeded).
        if (attempt === 20 || !/max clients|too many clients|EMAXCONN/i.test(String(error))) throw error;
        await new Promise((resolve) => setTimeout(resolve, 3000));
      }
    }
    if (!found) {
      await prisma.$disconnect();
      throw new Error('DATABASE_URL is not the database behind SEED_API_URL: the Sirius chapter writes copilot threads there, so both must be one environment');
    }
    // ConfigService with nothing loaded reads the process environment, which is where the secret is.
    return new SiriusDesk(api, prisma, new DelegationService(new ConfigService<Env, true>()), serviceToken);
  }

  close(): Promise<void> {
    return this.prisma.$disconnect();
  }

  // ── Nudges: one tap approves every step ──

  /** The tap on a nudge: its steps become actions that are already confirmed, in the account's "on the go" thread. */
  async approveNudge(who: Session, nudge: { kind: string; key: string; ask: string; steps: Step[] }): Promise<{ threadId: string; actionIds: string[] }> {
    const refused = nudge.steps.find((step) => !isNudgeWritable(step.method, step.path));
    if (refused) throw new Error(`A nudge may not propose ${refused.method} ${refused.path}`);
    const thread =
      (await this.prisma.copilotThread.findFirst({ where: { accountId: who.accountId, title: NUDGE_THREAD_TITLE }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })) ??
      (await this.prisma.copilotThread.create({ data: { accountId: who.accountId, title: NUDGE_THREAD_TITLE } }));
    const now = new Date();
    const actionIds: string[] = [];
    for (const step of nudge.steps) {
      const action = await this.prisma.pendingAction.create({
        data: { ...this.actionData(who, thread.id, step), status: 'CONFIRMED', decidedAt: now, expiresAt: new Date(now.getTime() + ACTION_TTL_MS) },
      });
      actionIds.push(action.id);
    }
    await this.say(thread.id, 'USER', `Approved: ${nudge.ask}`, [{ type: 'nudge-answer', kind: nudge.kind, key: nudge.key, actionIds }]);
    return { threadId: thread.id, actionIds };
  }

  /** The end of a nudge's run: steps that were never sent are withdrawn, and the outcome is the reply. */
  async finishNudge(threadId: string, actionIds: string[], text: string, links: Link[] = []): Promise<void> {
    await this.prisma.pendingAction.updateMany({ where: { id: { in: actionIds }, status: 'CONFIRMED', consumedAt: null }, data: { status: 'CANCELLED' } });
    await this.say(threadId, 'ASSISTANT', text, links.length ? [{ type: 'nudge-result', links }] : undefined);
  }

  // ── Chat: a card the user confirms in the conversation ──

  async openChat(who: Session, firstMessage: string): Promise<string> {
    const title = firstMessage.length <= 60 ? firstMessage : `${firstMessage.slice(0, 57).trimEnd()}…`;
    const thread = await this.prisma.copilotThread.create({ data: { accountId: who.accountId, title } });
    await this.say(thread.id, 'USER', firstMessage);
    return thread.id;
  }

  async say(threadId: string, role: 'USER' | 'ASSISTANT', content: string, parts?: Prisma.InputJsonValue): Promise<void> {
    await this.prisma.copilotMessage.create({ data: { threadId, role, content, parts } });
    await this.prisma.copilotThread.update({ where: { id: threadId }, data: { updatedAt: new Date() } });
  }

  /** Sirius answers with a confirm card: the change waits, PENDING, for the user. */
  async card(who: Session, threadId: string, reply: string, step: Step): Promise<string> {
    if (!isCopilotWritable(step.method, step.path)) throw new Error(`The copilot may not propose ${step.method} ${step.path}`);
    const action = await this.prisma.pendingAction.create({ data: { ...this.actionData(who, threadId, step), expiresAt: new Date(Date.now() + ACTION_TTL_MS) } });
    await this.say(threadId, 'ASSISTANT', reply, [{ type: 'action', actionId: action.id, summary: summary(step) }]);
    return action.id;
  }

  /** The user presses Confirm on the card. */
  async confirm(who: Session, threadId: string, actionId: string): Promise<void> {
    const { count } = await this.prisma.pendingAction.updateMany({
      where: { id: actionId, threadId, accountId: who.accountId, status: 'PENDING', expiresAt: { gt: new Date() } },
      data: { status: 'CONFIRMED', decidedAt: new Date() },
    });
    if (count !== 1) throw new Error(`Action ${actionId} was not waiting for an answer`);
    await this.say(threadId, 'USER', 'Confirmed', [{ type: 'action-answer', actionId, decision: 'confirm' }]);
  }

  // ── Carrying an approved change out ──

  /**
   * Makes an approved action's call as the agents service does (a delegated token for the user's session, and the
   * action's id for the gate, which uses it up), then reports how it went. A refusal by the backend is an outcome,
   * not an error: the action ends FAILED with the backend's reason.
   */
  async send<T = Record<string, unknown>>(who: Session, threadId: string, actionId: string): Promise<Sent<T>> {
    const action = await this.prisma.pendingAction.findUniqueOrThrow({ where: { id: actionId }, select: { method: true, path: true, body: true } });
    const session = await this.prisma.authSession.findFirstOrThrow({ where: { accountId: who.accountId, revokedAt: null }, orderBy: { createdAt: 'desc' }, select: { id: true } });
    const authorization = `Delegated ${this.delegation.mint({ sessionId: session.id, accountId: who.accountId, threadId })}`;
    let sent: Sent<T>;
    try {
      sent = { ok: true, body: await this.api.agent<T>(authorization, action.method, action.path, (action.body ?? undefined) as object | undefined, actionId) };
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      sent = { ok: false, reason: error.reason };
    }
    await this.api.agent(authorization, 'POST', `/copilot/actions/${actionId}/result`, { status: sent.ok ? 'EXECUTED' : 'FAILED' });
    return sent;
  }

  // ── What the background agents store ──

  /** A suggestion or a flag, recorded as the agents service records one. */
  recommend(payload: Record<string, unknown>): Promise<{ id: string }> {
    return this.api.agent<{ id: string }>(`Service ${this.serviceToken}`, 'POST', '/internal/agent/recommendations', payload);
  }

  /** Whether a suggestion about this subject is already there (the agents skip one they find, and so does the seed). */
  async raised(subjectKey: string): Promise<boolean> {
    return (await this.prisma.agentRecommendation.count({ where: { subjectKey, status: { not: 'STALE' } } })) > 0;
  }

  /** How many missions a volunteer is on now, as volunteer-v1 words a suggestion. */
  activeMissions(membershipId: string): Promise<number> {
    return this.prisma.volunteerAssignment.count({ where: { membershipId, status: 'ACCEPTED', mission: { status: { in: ['CREATED', 'IN_PROGRESS'] } } } });
  }

  /** An open request as the duplicate rule reads it. */
  request(id: string) {
    return this.prisma.aidRequest.findUnique({
      where: { id },
      select: { id: true, title: true, status: true, locationId: true, items: { select: { type: true, categoryId: true, description: true, targetQuantity: true, unit: true } } },
    });
  }

  /** An appeal as the suspicious-appeal rule reads it (the agents' open_appeals_for_flags query). */
  async appealFacts(requestId: string): Promise<AppealFacts> {
    const [row] = await this.prisma.$queryRaw<{ title: string; target: number | null; accountAgeHours: number; usual: number | null; lastDay: number }[]>`
      WITH appeal AS (
        SELECT r."id", r."title", r."submittedById", r."createdAt",
               (SELECT SUM(i."targetQuantity") FROM "RequestItem" i WHERE i."requestId" = r."id")::float AS "target"
        FROM "AidRequest" r WHERE r."eventId" IS NULL)
      SELECT a."title", a."target",
             (EXTRACT(EPOCH FROM (now() - p."createdAt")) / 3600)::float AS "accountAgeHours",
             (SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY o."target") FROM appeal o)::float AS "usual",
             (SELECT count(*) FROM appeal o WHERE o."submittedById" = a."submittedById" AND o."createdAt" > now() - interval '24 hours')::int AS "lastDay"
      FROM appeal a JOIN "Account" p ON p."id" = a."submittedById" WHERE a."id" = ${requestId}::uuid`;
    if (!row) throw new Error(`Appeal ${requestId} not found`);
    return { title: row.title, target: row.target ?? 0, accountAgeHours: row.accountAgeHours, usualTarget: row.usual, appealsByAccountLastDay: row.lastDay };
  }

  private actionData(who: Session, threadId: string, step: Step) {
    return {
      threadId,
      accountId: who.accountId,
      tool: step.tool,
      method: step.method,
      path: step.path,
      body: step.body as Prisma.InputJsonValue | undefined,
      // Hashed as the backend hashes the call it receives, so the action gate matches the two.
      bodyHash: bodyHash(step.body ?? {}),
      attachmentIds: [],
      uploadField: null,
      summary: summary(step),
    };
  }
}
