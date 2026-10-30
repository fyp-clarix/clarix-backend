// Writes the OpenAPI document without a database: preview mode registers routes but never
// instantiates providers, so Prisma does not connect and no secrets are needed.
// Usage: npm run openapi:export [-- <output path>]   (default: openapi.json)
import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

// Placeholders that only satisfy env validation; real values from .env are never read or embedded.
Object.assign(process.env, {
  NODE_ENV: 'test',
  DATABASE_URL: 'postgresql://openapi-export@127.0.0.1:1/unused',
  FRONTEND_ORIGINS: 'http://localhost',
  MASTER_KEY: Buffer.alloc(32).toString('base64'),
  OBSERVE_APP_KEY: 'openapi-export',
  OBSERVE_APP_SECRET: 'openapi-export',
});

// Imported after the env is set, because ConfigModule validates when AppModule loads.
const { NestFactory } = await import('@nestjs/core');
const { AppModule } = await import('../app.module.js');
const { configureRouting } = await import('../app.setup.js');
const { createOpenApiDocument } = await import('./openapi.document.js');

const output = resolve(process.argv[2] ?? 'openapi.json');

const app = await NestFactory.create(AppModule, { preview: true, logger: ['error'] });
configureRouting(app);

const document = createOpenApiDocument(app);
await writeFile(output, `${JSON.stringify(document, null, 2)}\n`);
await app.close();

console.log(`OpenAPI document written to ${output} (${Object.keys(document.paths).length} paths)`);
