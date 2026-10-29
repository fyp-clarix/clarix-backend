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

  app.setGlobalPrefix('api');
  app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
  // Validates only params that declare { schema }; an undeclared param passes through unchecked.
  app.useGlobalPipes(new StandardSchemaValidationPipe());
  app.use(cookieParser());

  const config = new DocumentBuilder()
    .setTitle('Clarix APIs')
    .setVersion('0.0.1')
    .build();

  const documentFactory = () => SwaggerModule.createDocument(app, config);
  SwaggerModule.setup('docs', app, documentFactory);

  const configService = app.get<ConfigService<Env, true>>(ConfigService);
  await app.listen(configService.getOrThrow('PORT', { infer: true }));
}

await bootstrap();
