import { type INestApplication, StandardSchemaValidationPipe, VersioningType } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import cookieParser from 'cookie-parser';
import type { Env } from './config/index.js';

// Route shape only (/api/v1/...); also used by the OpenAPI export, which runs without providers.
export function configureRouting(app: INestApplication) {
  app.setGlobalPrefix('api');
  app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
}

// Shared by main.ts and the e2e tests so both run the same HTTP pipeline.
export function configureApp(app: INestApplication) {
  const configService = app.get<ConfigService<Env, true>>(ConfigService);

  // The client IP behind Caddy, the Next.js dev rewrite or a tunnel (TRUST_PROXY_HOPS).
  app.getHttpAdapter().getInstance().set('trust proxy', configService.get('TRUST_PROXY_HOPS', { infer: true }));

  configureRouting(app);
  // Validates only params that declare { schema }; an undeclared param passes through unchecked.
  app.useGlobalPipes(new StandardSchemaValidationPipe());
  app.use(cookieParser());
  app.enableCors({
    origin: configService.getOrThrow('FRONTEND_ORIGINS', { infer: true }),
    credentials: true,
    allowedHeaders: ['Content-Type', 'X-CSRF-Token'],
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
  });
}
