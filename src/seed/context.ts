// Shared by the seed scripts that run inside the backend (reset, fund): the Nest context and the guards.
import 'dotenv/config';
import { NestFactory } from '@nestjs/core';
import { Wallet as EthersWallet } from 'ethers';
import { AppModule } from '../app.module.js';

export const SEED_PASSWORD_DEFAULT = 'password1234';
export const seedPassword = () => process.env.SEED_PASSWORD || SEED_PASSWORD_DEFAULT;

// How long a seed script waits for each transfer's receipt. Longer than a donate request's wait: nobody is waiting on a
// page, and a busy Sepolia block can take over a minute.
export const SEED_RECEIPT_TIMEOUT_MS = 120_000;

export function refuseProduction(): void {
  if (process.env.NODE_ENV === 'production') throw new Error('Refusing to seed with NODE_ENV=production');
}

export const databaseHost = () => new URL(process.env.DATABASE_URL ?? '').hostname;

/** The seed treasury is the gas wallet: it already pays gas, and on Sepolia it can hold the demo USDC too. */
export function treasuryAddress(): string {
  const key = process.env.GAS_WALLET_PRIVATE_KEY;
  if (!key) throw new Error('GAS_WALLET_PRIVATE_KEY is not set; the seed uses the gas wallet as its USDC treasury');
  return new EthersWallet(key).address;
}

export function treasuryKey(): string {
  const key = process.env.GAS_WALLET_PRIVATE_KEY;
  if (!key) throw new Error('GAS_WALLET_PRIVATE_KEY is not set');
  return key;
}

export async function withApp<T>(work: (app: Awaited<ReturnType<typeof NestFactory.createApplicationContext>>) => Promise<T>): Promise<T> {
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error', 'warn'] });
  try {
    return await work(app);
  } finally {
    await app.close();
  }
}

export function run(main: () => Promise<void>): void {
  main().then(
    () => process.exit(0),
    (error: unknown) => {
      console.error(error instanceof Error ? error.message : error);
      process.exit(1);
    },
  );
}
