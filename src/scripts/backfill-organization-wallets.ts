// Gives every organization that has no wallet one, as new organizations get at creation (2026-11-26).
// Usage: npm run wallets:backfill. Safe to run again: organizations that already have a wallet are skipped,
// and the one-wallet-per-organization unique index refuses a duplicate if two runs overlap.
//
// Creates key material only; it signs nothing and needs no gas. Prints organization names and new
// addresses, never keys.
import 'dotenv/config';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../app.module.js';
import { WalletService } from '../features/wallet/wallet.service.js';
import { PrismaService } from '../prisma/prisma.service.js';

async function main() {
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error', 'warn'] });
  try {
    const prisma = app.get(PrismaService);
    const wallets = app.get(WalletService);

    const missing = await prisma.organization.findMany({
      where: { wallet: null },
      orderBy: { createdAt: 'asc' },
      select: { id: true, name: true, createdAt: true },
    });

    for (const org of missing) {
      const wallet = await prisma.wallet.create({
        data: { ...wallets.toStoredWallet(wallets.generateWallet()), organizationId: org.id },
        select: { address: true },
      });
      console.log(`  ${org.name}: ${wallet.address}`);
    }
    console.log(missing.length ? `Created ${missing.length} organization wallet(s).` : 'Every organization already has a wallet.');
  } finally {
    await app.close();
  }
}

await main();
