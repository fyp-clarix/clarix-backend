import { NestFactory } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import { AppModule } from './app.module.js';
import { type Env } from './config/index.js';
import { SwaggerModule, DocumentBuilder } from '@nestjs/swagger';
import { ObserveInstrument } from './app.module.js';

async function bootstrap() {
  const app = await NestFactory.create(AppModule, {
    instrument: ObserveInstrument,
  });

  app.setGlobalPrefix('api/v1');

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
