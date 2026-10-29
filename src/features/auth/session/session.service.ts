import { Injectable } from "@nestjs/common";
import { SessionRepository, type SessionView } from "./session.repository.js";
import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import type { AuthenticatedSession } from "./session.types.js";

export const SESSION_TOKEN_BYTES = 32;
export const SESSION_IDLE_TTL_MS = 12 * 60 * 60 * 1000;
export const SESSION_ABSOLUTE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const SESSION_TOUCH_INTERVAL_MS = 60 * 1000;
export const SESSION_COOKIE_NAME = 'clarix_session';

@Injectable()
export class SessionService {
  constructor(
    private readonly repository: SessionRepository,
  ) {}

  async createAuthSession(accountId: string): Promise<{ token: string; session: SessionView }> {
    const { token, tokenHash } = this.generateAuthToken();

    const now = new Date();

    const session = await this.repository.create({
      account: { connect: { id: z.uuid().parse(accountId) } },
      tokenHash,
      createdAt: now,
      lastUsedAt: now,
      idleExpiresAt: new Date(now.getTime() + SESSION_IDLE_TTL_MS),
      absoluteExpiresAt: new Date(now.getTime() + SESSION_ABSOLUTE_TTL_MS),
    });

    return {
      token,
      session,
    }
  }

  async validateSession(token: string, now = new Date()): Promise<AuthenticatedSession | null> {
    const session = await this.repository.findByTokenHash(this.hashToken(token));

    if (
      !session ||
      session.revokedAt !== null ||
      session.idleExpiresAt <= now ||
      session.absoluteExpiresAt <= now ||
      session.account.status !== 'ACTIVE'
    ) {
      return null;
    }

    if (now.getTime() - session.lastUsedAt.getTime() >= SESSION_TOUCH_INTERVAL_MS) {
      // The DB CHECK requires idleExpiresAt <= absoluteExpiresAt.
      const idleExpiresAt = this.nextIdleExpiry(now, session.absoluteExpiresAt);
      // false means a logout revoked it between the read and this write.
      if (!(await this.repository.touch(session.id, now, idleExpiresAt))) return null;
    }

    return {
      sessionId: session.id,
      accountId: session.account.id,
      platformRole: session.account.platformRole,
    }
  }

  revokeSession(sessionId: string) {
    return this.repository.revoke(sessionId, new Date());
  }

  revokeAll(accountId: string) {
    return this.repository.revokeAllForAccount(accountId, new Date());
  }

  nextIdleExpiry(now: Date, absoluteExpiresAt: Date): Date {
    return new Date(
      Math.min(now.getTime() + SESSION_IDLE_TTL_MS, absoluteExpiresAt.getTime())
    );
  }

  async isExpired(sessionId: string, now: Date): Promise<boolean> {
    const session = await this.repository.findById(sessionId);

    return !session || session?.absoluteExpiresAt <= now && session?.idleExpiresAt <= now;
  }

  /**
   * Generates a secure token for authentication.
   * @returns An object containing the token to send to the client and the hash to store in the DB.
   */
  private generateAuthToken(): { token: string; tokenHash: Buffer<ArrayBuffer> } {
    // 1. Get 32 random bytes from Node's cryptographically secure random generator
    const rawBytes = randomBytes(SESSION_TOKEN_BYTES);

    // 2. Encode the bytes as base64url for the cookie
    // 'base64url' automatically handles removing +, /, and = 
    const token = rawBytes.toString('base64url');

    return {
      token,
      tokenHash: this.hashToken(token),
    };
  }

  private hashToken(token: string): Buffer<ArrayBuffer> {
    return createHash('sha256').update(token).digest();
  }
}
