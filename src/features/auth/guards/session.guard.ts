import { type CanActivate, type ExecutionContext, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { IS_EXTERNAL_WEBHOOK_KEY } from '../decorators/external-webhook.decorator.js';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator.js';
import { SessionService } from '../session/session.service.js';
import type { AuthenticatedRequest } from '../session/session.types.js';
import { CSRF_HEADER, SESSION_COOKIE_NAME, UNSAFE_METHODS } from '../session/session.constants.js';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../../../config/env.schema.js';
import { getRequestOrigin } from './request-origin.js';

// Registered globally in AuthModule: every route needs a valid session unless marked @Public().
@Injectable()
export class SessionGuard implements CanActivate {
  private readonly allowedOrigins: Set<string>;

  constructor(
    private readonly reflector: Reflector,
    private readonly sessionService: SessionService,
    config: ConfigService<Env, true>,
  ) {
    this.allowedOrigins = new Set(config.getOrThrow('FRONTEND_ORIGINS', { infer: true }));
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const isUnsafe = UNSAFE_METHODS.has(request.method);

    // 0. A provider's webhook: no browser is involved, and the handler verifies the signed payload.
    const isExternalWebhook = this.reflector.getAllAndOverride<boolean>(IS_EXTERNAL_WEBHOOK_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isExternalWebhook) return true;

    // 1. Before the @Public check, so login and register are protected from login CSRF.
    if (isUnsafe) {
      const origin = getRequestOrigin(request);
      if (!origin || !this.allowedOrigins.has(origin)) {
        throw new ForbiddenException('Origin not allowed');
      }
    }

    // 2.
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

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
}
