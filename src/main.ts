import { NestFactory } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import { AppModule } from './app.module.js';
import { type Env } from './config/index.js';
import { SwaggerModule, DocumentBuilder } from '@nestjs/swagger';
import { ObserveInstrument } from './app.module.js';
import { configureApp } from './app.setup.js';

async function bootstrap() {
  const app = await NestFactory.create(AppModule, {
    instrument: ObserveInstrument,
  });
  const configService = app.get<ConfigService<Env, true>>(ConfigService);

  configureApp(app);

  const config = new DocumentBuilder()
    .setTitle('Clarix APIs')
    .setVersion('0.0.1')
    .build();

  const documentFactory = () => SwaggerModule.createDocument(app, config);
  SwaggerModule.setup('docs', app, documentFactory);

  await app.listen(configService.getOrThrow('PORT', { infer: true }));
}

await bootstrap();

