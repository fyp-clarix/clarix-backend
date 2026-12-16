import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import type { Env } from '../../../config/env.schema.js';

/** How long a delegated token works: one copilot turn, with room for slow tool calls. */
export const DELEGATION_TTL_MS = 5 * 60 * 1000;

const payloadSchema = z.object({ sid: z.uuid(), aid: z.uuid(), tid: z.uuid().optional(), exp: z.number() });
/** `threadId` null: a read-only token (2026-12-16). With no thread it can never write, not even copilot bookkeeping. */
export type Delegation = { sessionId: string; accountId: string; threadId: string | null };

/**
 * Short-lived tokens that let the agents service call the API as one signed-in user, for one copilot thread
 * (2026-12-01). The browser's session cookie never leaves the backend. A delegated token reads freely, but
 * writes only what the user confirmed (see CopilotActionGate). It dies with the session it was minted from.
 * A token minted without a thread (mintReadOnly) only reads: SessionGuard refuses it on every unsafe method.
 */
@Injectable()
export class DelegationService {
  private readonly secret: string | undefined;

  constructor(config: ConfigService<Env, true>) {
    this.secret = config.get('AGENT_DELEGATION_SECRET', { infer: true });
  }

  get enabled(): boolean {
    return !!this.secret;
  }

  mint({ sessionId, accountId, threadId }: Delegation, now = Date.now()): string {
    if (!this.secret) throw new Error('AGENT_DELEGATION_SECRET is not set');
    const payload = Buffer.from(JSON.stringify({ sid: sessionId, aid: accountId, ...(threadId && { tid: threadId }), exp: now + DELEGATION_TTL_MS })).toString('base64url');
    return `${payload}.${this.sign(payload)}`;
  }

  /** For calls where the agents service only looks things up as the user (nudges, form filling, matching). */
  mintReadOnly({ sessionId, accountId }: Omit<Delegation, 'threadId'>, now = Date.now()): string {
    return this.mint({ sessionId, accountId, threadId: null }, now);
  }

  verify(token: string, now = Date.now()): Delegation | null {
    if (!this.secret) return null;
    const [payload, signature] = token.split('.');
    if (!payload || !signature) return null;
    const expected = Buffer.from(this.sign(payload));
    const given = Buffer.from(signature);
    if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;

    const parsed = payloadSchema.safeParse(JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')));
    if (!parsed.success || parsed.data.exp <= now) return null;
    return { sessionId: parsed.data.sid, accountId: parsed.data.aid, threadId: parsed.data.tid ?? null };
  }

  /**
   * Signs an attachment action's upload as made by the backend itself (POST /copilot/actions/{id}/execute), never by
   * the agents service: the guard refuses an attachment action without it, so the stored files can't be swapped.
   */
  executorSignature(actionId: string): string {
    if (!this.secret) throw new Error('AGENT_DELEGATION_SECRET is not set');
    return this.sign(`executor:${actionId}`);
  }

  verifyExecutor(actionId: string, signature: unknown): boolean {
    if (!this.secret || typeof signature !== 'string') return false;
    const expected = Buffer.from(this.sign(`executor:${actionId}`));
    const given = Buffer.from(signature);
    return expected.length === given.length && timingSafeEqual(expected, given);
  }

  private sign(payload: string): string {
    return createHmac('sha256', this.secret!).update(payload).digest('base64url');
  }
}
