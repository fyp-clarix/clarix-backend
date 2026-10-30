import type { INestApplication } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';

// Single source for the served Swagger UI and the exported openapi.json.
export function createOpenApiDocument(app: INestApplication) {
  const config = new DocumentBuilder()
    .setTitle('Clarix APIs')
    .setVersion('0.0.1')
    .build();

  return SwaggerModule.createDocument(app, config);
}
