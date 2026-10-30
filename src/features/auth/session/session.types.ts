import type { Request } from 'express';
import type { PlatformRole } from '../../../generated/prisma/enums.js';

export type AuthenticatedSession = {
  sessionId: string;
  accountId: string;
  platformRole: PlatformRole;
  csrfToken: string;
};

export type AuthenticatedRequest = Request & { auth?: AuthenticatedSession };
