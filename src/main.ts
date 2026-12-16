import { NestFactory } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import { AppModule } from './app.module.js';
import { type Env } from './config/index.js';
import { SwaggerModule } from '@nestjs/swagger';
// import { ObserveInstrument } from './app.module.js';
import { configureApp } from './app.setup.js';
import { createOpenApiDocument } from './openapi/openapi.document.js';

async function bootstrap() {
  const app = await NestFactory.create(AppModule, {
    // instrument: ObserveInstrument,
  });
  const configService = app.get<ConfigService<Env, true>>(ConfigService);

  configureApp(app);

  const documentFactory = () => createOpenApiDocument(app);
  // Under /api so the reverse proxy routes it to the backend; the global prefix does not apply to Swagger.
  SwaggerModule.setup('api/docs', app, documentFactory);

  await app.listen(configService.getOrThrow('PORT', { infer: true }));
}

await bootstrap();

