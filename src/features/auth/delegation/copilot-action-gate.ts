import { TransactionHost } from '@nestjs-cls/transactional';
import type { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma';
import { Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { PendingActionStatus } from '../../../generated/prisma/enums.js';
import type { PrismaService } from '../../../prisma/prisma.service.js';

/** The API path without its /api/v1 prefix or query, as PendingAction.path stores it. */
export const apiPath = (originalUrl: string) => originalUrl.split('?')[0].replace(/^\/api\/v\d+/, '');

/** sha256 of JSON with sorted keys, so the agent and the backend hash the same body the same way. */
export function bodyHash(body: unknown): string {
  const canonical = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(canonical);
    if (value && typeof value === 'object') {
      return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical((value as Record<string, unknown>)[key])]));
    }
    return value;
  };
  return createHash('sha256').update(JSON.stringify(canonical(body ?? {}))).digest('hex');
}

/**
 * The one door through which a delegated token may write (2026-12-01): the call must name a PendingAction the
 * user CONFIRMED in this thread, not yet used or expired, with the same method, path and (for a JSON body) the
 * same body hash. It is consumed in the same statement, so a replayed call finds nothing.
 */
@Injectable()
export class CopilotActionGate {
  constructor(private readonly txHost: TransactionHost<TransactionalAdapterPrisma<PrismaService>>) {}

  /**
   * `executor`: the call carries the backend's own signature for this action. Only then may an action with chat
   * attachments be used (the backend builds that upload from the stored files); without it, only actions with none.
   */
  async consume(input: { actionId: string; accountId: string; threadId: string; method: string; path: string; body: unknown; multipart: boolean; executor: boolean }): Promise<boolean> {
    const now = new Date();
    const { count } = await this.txHost.tx.pendingAction.updateMany({
      where: {
        id: input.actionId,
        accountId: input.accountId,
        threadId: input.threadId,
        status: PendingActionStatus.CONFIRMED,
        consumedAt: null,
        expiresAt: { gt: now },
        method: input.method,
        path: input.path,
        // A multipart body (pictures, proof photos) is parsed after guards run, so those actions bind method and path.
        bodyHash: input.multipart ? null : bodyHash(input.body),
        attachmentIds: input.executor ? { isEmpty: false } : { isEmpty: true },
      },
      data: { consumedAt: now },
    });
    return count === 1;
  }
}
