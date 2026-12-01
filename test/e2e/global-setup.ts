import { type ChildProcess, execFileSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TestProject } from 'vitest/node';
import { E2E_FRONTEND_ORIGIN } from './constants.js';

// Starts a disposable PostgreSQL for the e2e run, unless E2E_DATABASE_URL points at one (CI service container).
// Never point this at Supabase or any shared database: every test truncates all tables.

const DEFAULT_PG_BIN = '/opt/homebrew/opt/postgresql@18/bin';
const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

function pgBin(name: string): string {
  const dir = process.env.PG_BIN ?? DEFAULT_PG_BIN;
  const path = join(dir, name);
  return existsSync(path) ? path : name; // fall back to PATH
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.unref();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      server.close(() => {
        if (address && typeof address === 'object') resolve(address.port);
        else reject(new Error('Could not allocate a port'));
      });
    });
  });
}

function assertLocal(databaseUrl: string) {
  const { hostname } = new URL(databaseUrl);
  if (!LOCAL_HOSTS.has(hostname)) {
    throw new Error(`Refusing to run e2e tests against non-local database host "${hostname}"`);
  }
}

export default async function setup(project: TestProject) {
  let databaseUrl = process.env.E2E_DATABASE_URL;
  let teardown = async () => {};

  if (!databaseUrl) {
    const dataDir = await mkdtemp(join(tmpdir(), 'clarix-e2e-pg-'));
    const port = await freePort();
    // C locale avoids initdb locale failures; no Unix socket because long temp paths exceed its limit.
    const env = { ...process.env, LANG: 'C', LC_ALL: 'C' };

    execFileSync(pgBin('initdb'), ['-D', dataDir, '-U', 'postgres', '-A', 'trust'], { env, stdio: 'ignore' });
    execFileSync(
      pgBin('pg_ctl'),
      ['-D', dataDir, '-l', join(dataDir, 'postgres.log'), '-w', '-o', `-p ${port} -h 127.0.0.1 -c unix_socket_directories=''`, 'start'],
      { env, stdio: 'ignore' },
    );
    execFileSync(pgBin('createdb'), ['-h', '127.0.0.1', '-p', String(port), '-U', 'postgres', 'clarix_e2e'], { env, stdio: 'ignore' });

    databaseUrl = `postgresql://postgres@127.0.0.1:${port}/clarix_e2e`;
    teardown = async () => {
      execFileSync(pgBin('pg_ctl'), ['-D', dataDir, '-w', '-m', 'fast', 'stop'], { env, stdio: 'ignore' });
      await rm(dataDir, { recursive: true, force: true });
    };
  }

  assertLocal(databaseUrl);

  // A throwaway Redis for live updates, never Upstash: tests would mix with development messages and spend its quota.
  let redis: ChildProcess;
  let redisUrl: string;
  try {
    ({ redis, redisUrl } = await startRedis());
  } catch (error) {
    await teardown();
    throw error;
  }
  const stopDatabase = teardown;
  teardown = async () => {
    redis.kill();
    await stopDatabase();
  };

  try {
    execFileSync('npx', ['prisma', 'migrate', 'deploy', '--config', 'prisma7.config.ts'], {
      env: { ...process.env, DATABASE_URL: databaseUrl },
      stdio: 'ignore',
    });
  } catch (error) {
    await teardown();
    throw error;
  }

  // Explicit values so nothing falls back to the developer's .env (which may hold a real database URL).
  // A local stand-in for the agents service, started by the copilot spec on this port.
  const agentsPort = await freePort();

  project.provide('e2eEnv', {
    NODE_ENV: 'test',
    DATABASE_URL: databaseUrl,
    REDIS_URL: redisUrl,
    FRONTEND_ORIGINS: E2E_FRONTEND_ORIGIN,
    MASTER_KEY: randomBytes(32).toString('base64'),
    MASTER_KEY_VERSION: '1',
    ADMIN_BOOTSTRAP_TOKEN: randomBytes(32).toString('base64url'),
    OBSERVE_APP_KEY: 'e2e',
    OBSERVE_APP_SECRET: 'e2e',
    // Uploads go to a throwaway folder, never to Supabase.
    STORAGE_DRIVER: 'local',
    STORAGE_LOCAL_DIR: mkdtempSync(join(tmpdir(), 'clarix-e2e-storage-')),
    // Token transfers and Transak are answered in-process, never by Sepolia or Transak.
    CHAIN_DRIVER: 'test',
    TRANSAK_DRIVER: 'test',
    AUDIT_CHAIN_DRIVER: 'test',
    // The agents service (2026-12-01): a stub in test/copilot.e2e-spec.ts answers turns.
    AGENTS_URL: `http://127.0.0.1:${agentsPort}`,
    AGENT_SERVICE_TOKEN: randomBytes(32).toString('base64url'),
    AGENT_DELEGATION_SECRET: randomBytes(32).toString('base64url'),
  });

  return teardown;
}

// redis-server on a free local port, without persistence; resolves once it accepts connections.
async function startRedis(): Promise<{ redis: ChildProcess; redisUrl: string }> {
  const port = await freePort();
  const redis = spawn(process.env.REDIS_SERVER ?? 'redis-server', ['--port', String(port), '--bind', '127.0.0.1', '--save', '', '--appendonly', 'no'], { stdio: ['ignore', 'pipe', 'ignore'] });
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('redis-server did not start (brew install redis, or set REDIS_SERVER)')), 10_000);
    redis.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    redis.stdout!.on('data', (chunk: Buffer) => {
      if (chunk.toString().includes('Ready to accept connections')) {
        clearTimeout(timer);
        resolve();
      }
    });
  });
  return { redis, redisUrl: `redis://127.0.0.1:${port}` };
}

declare module 'vitest' {
  export interface ProvidedContext {
    e2eEnv: Record<string, string>;
  }
}
