import { createParamDecorator, type ExecutionContext, ForbiddenException } from '@nestjs/common';
import type { AuthenticatedRequest, RequestDelegation } from '../session/session.types.js';

/** The copilot delegation on this call; 403 when the caller is the user's own browser, not the copilot. */
export const CurrentDelegation = createParamDecorator((_data: unknown, context: ExecutionContext): RequestDelegation => {
  const { delegation } = context.switchToHttp().getRequest<AuthenticatedRequest>();
  if (!delegation) throw new ForbiddenException('Only the copilot calls this');
  return delegation;
});
