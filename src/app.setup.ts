import { type INestApplication, StandardSchemaValidationPipe, VersioningType } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import cookieParser from 'cookie-parser';
import type { Env } from './config/index.js';

// Shared by main.ts and the e2e tests so both run the same HTTP pipeline.
export function configureApp(app: INestApplication) {
  const configService = app.get<ConfigService<Env, true>>(ConfigService);

  app.setGlobalPrefix('api');
  app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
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
