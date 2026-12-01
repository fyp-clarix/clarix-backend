import { Injectable } from "@nestjs/common";
import { SessionRepository, type SessionView } from "./session.repository.js";
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import type { AuthenticatedSession } from "./session.types.js";
import { SESSION_IDLE_TTL_MS, SESSION_ABSOLUTE_TTL_MS, SESSION_TOUCH_INTERVAL_MS, SESSION_TOKEN_BYTES } from "./session.constants.js";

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

  /**
   * Whether a session is still usable, without extending it: an open live stream checks this on each heartbeat,
   * so a sign-out, expiry or suspension ends it.
   */
  async isActive(sessionId: string, now = new Date()): Promise<boolean> {
    const session = await this.repository.findById(sessionId);
    return (
      !!session &&
      session.revokedAt === null &&
      session.idleExpiresAt > now &&
      session.absoluteExpiresAt > now &&
      session.account.status === 'ACTIVE'
    );
  }

  async validate(token: string, now = new Date()): Promise<Omit<AuthenticatedSession, 'csrfToken'> | null> {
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

  /**
   * The session behind a copilot delegated token, if it is still usable; not extended, so a delegated call
   * never keeps a session alive on its own. A sign-out, expiry or suspension ends the delegation with it.
   */
  async validateById(sessionId: string, accountId: string, now = new Date()): Promise<Omit<AuthenticatedSession, 'csrfToken'> | null> {
    const session = await this.repository.findById(sessionId);
    if (
      !session ||
      session.account.id !== accountId ||
      session.revokedAt !== null ||
      session.idleExpiresAt <= now ||
      session.absoluteExpiresAt <= now ||
      session.account.status !== 'ACTIVE'
    ) {
      return null;
    }
    return { sessionId: session.id, accountId: session.account.id, platformRole: session.account.platformRole };
  }

  revoke(sessionId: string) {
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

  // Bound to the session: only someone holding the HttpOnly session token can compute it.
  deriveCsrfToken(sessionToken: string): string {
    return createHmac('sha256', sessionToken).update('clarix-csrf-v1').digest('base64url');
  }

  verifyCsrfToken(expected: string, provided: unknown): boolean {
    if (typeof provided !== 'string') return false;

    const a = Buffer.from(expected);
    const b = Buffer.from(provided);

    // timingSafeEqual throws on different lengths, so check that first.
    return a.length === b.length && timingSafeEqual(a, b);
  }
}
