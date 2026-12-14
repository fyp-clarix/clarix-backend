import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/app.setup.js';
import { PrismaService } from '../../src/prisma/prisma.service.js';
import { readFileSync } from 'node:fs';
import { AUDIT_CHAIN_DRIVER } from '../../src/features/audit/audit-chain.types.js';
import { CHAIN_DRIVER } from '../../src/features/chain/chain.types.js';
import { TRANSAK_CLIENT } from '../../src/features/payment/transak/transak.types.js';
import { E2E_FRONTEND_ORIGIN } from './constants.js';
import { FakeAuditChainDriver } from './fake-audit-chain.driver.js';
import { FakeChainDriver } from './fake-chain.driver.js';
import { FakeTransakClient } from './fake-transak.client.js';
import { FastPasswordService } from './fast-password.service.js';
import { PasswordService } from '../../src/features/auth/services/password.service.js';

export const ORIGIN = E2E_FRONTEND_ORIGIN;
export const API = '/api/v1';

// Tests never reach Sepolia or Transak: get the fakes with app.get<FakeChainDriver>(CHAIN_DRIVER),
// app.get<FakeTransakClient>(TRANSAK_CLIENT) and app.get<FakeAuditChainDriver>(AUDIT_CHAIN_DRIVER).
export async function createTestApp(): Promise<INestApplication<App>> {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(CHAIN_DRIVER)
    .useValue(new FakeChainDriver())
    .overrideProvider(TRANSAK_CLIENT)
    .useValue(new FakeTransakClient())
    .overrideProvider(AUDIT_CHAIN_DRIVER)
    .useValue(new FakeAuditChainDriver())
    .overrideProvider(PasswordService)
    .useClass(FastPasswordService)
    .compile();
  const app = moduleRef.createNestApplication<INestApplication<App>>();
  configureApp(app);
  await app.init();
  return app;
}

// TRUNCATE skips the ActivityLog row-level append-only trigger, which only fires on UPDATE/DELETE.
export async function resetDatabase(app: INestApplication) {
  const prisma = app.get(PrismaService);
  const tables = await prisma.$queryRaw<{ tablename: string }[]>`
    SELECT tablename FROM pg_tables
    WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'
  `;
  if (tables.length === 0) return;

  const list = tables.map(({ tablename }) => `"public"."${tablename}"`).join(', ');
  await prisma.$executeRawUnsafe(`TRUNCATE ${list} RESTART IDENTITY CASCADE`);

  // TRUNCATE also empties the lookup tables; restore the categories and places from the real seed.
  for (const statement of seedStatements) await prisma.$executeRawUnsafe(statement);
}

// prisma/seed-lookup.sql split into statements: a prepared statement may hold only one.
const seedStatements = readFileSync(new URL('../../prisma/seed-lookup.sql', import.meta.url), 'utf8')
  .replace(/^--.*$/gm, '')
  .split(/;\s*$/m)
  .map((statement) => statement.trim())
  .filter(Boolean);

// The ids prisma/seed-lookup.sql gives its rows.
export const seeded = {
  food: '019a4b00-0000-7000-8000-000000000001',
  water: '019a4b00-0000-7000-8000-000000000002',
  bukitJalil: '019a4b00-0000-7000-8000-000000000101',
  darulMakmur: '019a4b00-0000-7000-8000-000000000104',
} as const;

// supertest has no HTTPS, so its cookie jar would drop the Secure session cookie; carry it by hand.
export function sessionCookie(res: request.Response): string {
  const header = res.headers['set-cookie'] as unknown as string[] | undefined;
  const cookie = header?.find((c) => c.startsWith('clarix_session='));
  if (!cookie) throw new Error('Response did not set clarix_session');
  return cookie.split(';')[0];
}

export const testAccount = {
  email: 'member@example.com',
  password: 'correct horse battery',
  displayName: 'Test Member',
};

// Not async: returning the supertest Test keeps .expect() chainable.
export function register(
  app: INestApplication<App>,
  body: Partial<typeof testAccount> & { phone?: string } = {},
) {
  return request(app.getHttpServer())
    .post(`${API}/auth/register`)
    .set('Origin', ORIGIN)
    .send({ ...testAccount, ...body });
}

export async function login(
  app: INestApplication<App>,
  { email = testAccount.email, password = testAccount.password } = {},
) {
  const res = await request(app.getHttpServer())
    .post(`${API}/auth/login`)
    .set('Origin', ORIGIN)
    .send({ email, password });

  if (res.status !== 200) throw new Error(`Login failed with ${res.status}: ${JSON.stringify(res.body)}`);

  return { res, cookie: sessionCookie(res), csrfToken: res.body.csrfToken as string };
}

export const testAdmin = {
  email: 'admin@example.com',
  password: 'admin correct horse',
  displayName: 'Test Admin',
};

// ADMIN_BOOTSTRAP_TOKEN is provided by global-setup.
export function bootstrapAdmin(
  app: INestApplication<App>,
  { token = process.env.ADMIN_BOOTSTRAP_TOKEN, ...body }: Partial<typeof testAdmin> & { token?: string } = {},
) {
  return request(app.getHttpServer())
    .post(`${API}/auth/bootstrap-admin`)
    .set('Origin', ORIGIN)
    .send({ ...testAdmin, ...body, token });
}
