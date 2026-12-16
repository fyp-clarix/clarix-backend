import type { Request } from 'express';
import type { PlatformRole } from '../../../generated/prisma/enums.js';

export type AuthenticatedSession = {
  sessionId: string;
  accountId: string;
  platformRole: PlatformRole;
  csrfToken: string;
};

/** Set when the copilot calls as the user (a delegated token): which thread it is working in. */
export type RequestDelegation = { sessionId: string; accountId: string; threadId: string };

/** `threadId` is null for a read-only token, which SessionGuard lets through on safe methods only. */
export type AuthenticatedRequest = Request & {
  auth?: AuthenticatedSession;
  delegation?: Omit<RequestDelegation, 'threadId'> & { threadId: string | null };
};
