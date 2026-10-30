import { NestFactory } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import { AppModule } from './app.module.js';
import { type Env } from './config/index.js';
import { SwaggerModule, DocumentBuilder } from '@nestjs/swagger';
import { ObserveInstrument } from './app.module.js';
import { StandardSchemaValidationPipe, VersioningType } from '@nestjs/common';
import cookieParser from 'cookie-parser';

async function bootstrap() {
  const app = await NestFactory.create(AppModule, {
    instrument: ObserveInstrument,
  });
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

  const config = new DocumentBuilder()
    .setTitle('Clarix APIs')
    .setVersion('0.0.1')
    .build();

  const documentFactory = () => SwaggerModule.createDocument(app, config);
  SwaggerModule.setup('docs', app, documentFactory);

  await app.listen(configService.getOrThrow('PORT', { infer: true }));
}

await bootstrap();
