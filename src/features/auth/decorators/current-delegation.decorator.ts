import { createParamDecorator, type ExecutionContext, ForbiddenException } from '@nestjs/common';
import type { AuthenticatedRequest, RequestDelegation } from '../session/session.types.js';

/** The copilot delegation on this call; 403 when the caller is the user's own browser, not the copilot. */
export const CurrentDelegation = createParamDecorator((_data: unknown, context: ExecutionContext): RequestDelegation => {
  const { delegation } = context.switchToHttp().getRequest<AuthenticatedRequest>();
  if (!delegation) throw new ForbiddenException('Only the copilot calls this');
  // A read-only token has no thread; the guard already refuses it on unsafe methods, where this is used.
  const { threadId } = delegation;
  if (!threadId) throw new ForbiddenException('This token can only read');
  return { ...delegation, threadId };
});
