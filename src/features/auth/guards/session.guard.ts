import { type CanActivate, type ExecutionContext, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { timingSafeEqual } from 'node:crypto';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator.js';
import { AGENT_SERVICE_KEY, COPILOT_WRITABLE_KEY, USER_ONLY_KEY } from '../decorators/agent-access.decorator.js';
import { SessionService } from '../session/session.service.js';
import type { AuthenticatedRequest } from '../session/session.types.js';
import { CSRF_HEADER, SESSION_COOKIE_NAME, UNSAFE_METHODS } from '../session/session.constants.js';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../../../config/env.schema.js';
import { getRequestOrigin } from './request-origin.js';
import { DelegationService } from '../delegation/delegation.service.js';
import { apiPath, CopilotActionGate } from '../delegation/copilot-action-gate.js';
import { ClsService } from 'nestjs-cls';
import { ACTIVITY_CORRELATION_ID } from '../../activity-log/activity-log.types.js';

export const COPILOT_ACTION_HEADER = 'x-copilot-action';
/** The backend's own signature on an attachment upload it makes for a confirmed action. */
export const COPILOT_EXECUTOR_HEADER = 'x-copilot-executor';

// Registered globally in AuthModule: every route needs a valid session unless marked @Public().
// Two server-to-server credentials (2026-12-01) arrive in the Authorization header instead of a cookie:
//   "Service <token>"   the agents service itself, only on @AgentServiceOnly routes;
//   "Delegated <token>" the copilot acting as one user: reads, its own bookkeeping, and confirmed actions only.
@Injectable()
export class SessionGuard implements CanActivate {
  private readonly allowedOrigins: Set<string>;
  private readonly serviceToken: string | undefined;

  constructor(
    private readonly reflector: Reflector,
    private readonly sessionService: SessionService,
    private readonly delegation: DelegationService,
    private readonly actionGate: CopilotActionGate,
    private readonly cls: ClsService,
    config: ConfigService<Env, true>,
  ) {
    this.allowedOrigins = new Set(config.getOrThrow('FRONTEND_ORIGINS', { infer: true }));
    this.serviceToken = config.get('AGENT_SERVICE_TOKEN', { infer: true });
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const isUnsafe = UNSAFE_METHODS.has(request.method);
    const flag = (key: string) => this.reflector.getAllAndOverride<boolean>(key, [context.getHandler(), context.getClass()]) === true;

    const [scheme, credential] = (request.headers.authorization ?? '').split(' ');
    if (scheme === 'Service') return this.service(credential, flag(AGENT_SERVICE_KEY));
    if (flag(AGENT_SERVICE_KEY)) throw new UnauthorizedException();
    if (scheme === 'Delegated') return this.delegated(request, credential, isUnsafe, flag);

    // 1. Before the @Public check, so login and register are protected from login CSRF.
    if (isUnsafe) {
      const origin = getRequestOrigin(request);
      if (!origin || !this.allowedOrigins.has(origin)) {
        throw new ForbiddenException('Origin not allowed');
      }
    }

    // 2.
    if (flag(IS_PUBLIC_KEY)) return true;

    // 3.
    const token: unknown = request.cookies?.[SESSION_COOKIE_NAME];
    if (typeof token !== 'string' || token.length === 0) throw new UnauthorizedException();

    const session = await this.sessionService.validate(token);
    if (!session) throw new UnauthorizedException();

    // 4.
    const csrfToken = this.sessionService.deriveCsrfToken(token);
    if (isUnsafe && !this.sessionService.verifyCsrfToken(csrfToken, request.headers[CSRF_HEADER])) {
      throw new ForbiddenException('Invalid CSRF token');
    }

    request.auth = { ...session, csrfToken };
    return true;
  }

  private service(credential: string | undefined, allowed: boolean): boolean {
    if (!this.serviceToken || !credential) throw new UnauthorizedException();
    const a = Buffer.from(this.serviceToken);
    const b = Buffer.from(credential);
    if (a.length !== b.length || !timingSafeEqual(a, b)) throw new UnauthorizedException();
    if (!allowed) throw new ForbiddenException('The agents service may only call its internal routes');
    return true;
  }

  private async delegated(request: AuthenticatedRequest, credential: string | undefined, isUnsafe: boolean, flag: (key: string) => boolean): Promise<boolean> {
    const delegation = credential ? this.delegation.verify(credential) : null;
    if (!delegation) throw new UnauthorizedException();
    if (flag(USER_ONLY_KEY)) throw new ForbiddenException('Only the user can do this');

    const session = await this.sessionService.validateById(delegation.sessionId, delegation.accountId);
    if (!session) throw new UnauthorizedException();

    // A read-only token (no thread, 2026-12-16) never writes: not a confirmed action, not copilot bookkeeping.
    const { threadId } = delegation;
    if (isUnsafe && !threadId) throw new ForbiddenException('This token can only read');

    if (isUnsafe && threadId && !flag(COPILOT_WRITABLE_KEY)) {
      const actionId = request.headers[COPILOT_ACTION_HEADER];
      const allowed =
        typeof actionId === 'string' &&
        (await this.actionGate.consume({
          actionId,
          accountId: delegation.accountId,
          threadId,
          method: request.method,
          path: apiPath(request.originalUrl),
          body: request.body,
          multipart: (request.headers['content-type'] ?? '').startsWith('multipart/'),
          executor: this.delegation.verifyExecutor(actionId, request.headers[COPILOT_EXECUTOR_HEADER]),
        }));
      if (!allowed) throw new ForbiddenException('The copilot can only make a change the user confirmed');
      // Every activity-log entry this write makes carries the action's id, so it traces back to the user's approval.
      this.cls.set(ACTIVITY_CORRELATION_ID, actionId);
    }

    request.auth = { ...session, csrfToken: '' };
    request.delegation = delegation;
    return true;
  }
}
