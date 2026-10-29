import { TransactionHost } from "@nestjs-cls/transactional";
import { TransactionalAdapterPrisma } from "@nestjs-cls/transactional-adapter-prisma";
import { Injectable } from "@nestjs/common";
import { PrismaService } from "../../../prisma/prisma.service.js";
import { Prisma } from "../../../generated/prisma/client.js";

export const sessionView = {
  id: true,
  accountId: true,
  createdAt: true,
  lastUsedAt: true,
  idleExpiresAt: true,
  absoluteExpiresAt: true,
  revokedAt: true,
} satisfies Prisma.AuthSessionSelect;

export type SessionView = Prisma.AuthSessionGetPayload<{ select: typeof sessionView }>;

export const authenticatedSessionView = {
  ...sessionView,
  account: { select: { id: true, platformRole: true, status: true } },
} satisfies Prisma.AuthSessionSelect;

// Validity rules (expiry, revocation, account status) live in SessionService.
@Injectable()
export class SessionRepository {
  constructor(
    private readonly txHost: TransactionHost<TransactionalAdapterPrisma<PrismaService>>,
  ) {}

  create(data: Prisma.AuthSessionCreateInput) {
    return this.txHost.tx.authSession.create({ data, select: sessionView });
  }

  findByTokenHash(tokenHash: Uint8Array<ArrayBuffer>) {
    return this.txHost.tx.authSession.findUnique({
      where: { tokenHash },
      select: authenticatedSessionView,
    });
  }

  findById(id: string) {
    return this.txHost.tx.authSession.findUnique({
      where: { id },
      select: authenticatedSessionView,
    });
  }

  findActiveByAccountId(accountId: string, now: Date) {
    return this.txHost.tx.authSession.findMany({
      where: {
        accountId,
        revokedAt: null,
        idleExpiresAt: { gt: now },
        absoluteExpiresAt: { gt: now },
      },
      orderBy: [{ lastUsedAt: "desc" }, { id: "desc" }],
      select: sessionView,
    });
  }

  // DB CHECK requires idleExpiresAt <= absoluteExpiresAt; the caller caps it.
  // Skips revoked rows so a request racing a logout cannot extend that session.
  async touch(id: string, lastUsedAt: Date, idleExpiresAt: Date): Promise<boolean> {
    const { count } = await this.txHost.tx.authSession.updateMany({
      where: { id, revokedAt: null },
      data: { lastUsedAt, idleExpiresAt },
    });

    return count === 1;
  }

  // Idempotent: an already revoked session keeps its original revokedAt.
  async revoke(id: string, revokedAt: Date): Promise<boolean> {
    const { count } = await this.txHost.tx.authSession.updateMany({
      where: { id, revokedAt: null },
      data: { revokedAt },
    });

    return count === 1;
  }

  // Password change passes exceptId to keep the current session; suspension omits it.
  async revokeAllForAccount(
    accountId: string,
    revokedAt: Date,
    exceptId?: string,
  ): Promise<number> {
    const { count } = await this.txHost.tx.authSession.updateMany({
      where: {
        accountId,
        revokedAt: null,
        ...(exceptId && { id: { not: exceptId } }),
      },
      data: { revokedAt },
    });

    return count;
  }
}
