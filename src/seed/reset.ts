// Empties the database for a fresh demo seed. Usage: npm run db:seed:reset -- --confirm <database host>
//
// 1. Moves any USDC still in an app wallet to the gas wallet (the seed treasury): wallet keys live only in
//    this database, so emptying it would strand those funds for good.
// 2. TRUNCATEs every table except _prisma_migrations (TRUNCATE is not stopped by the activity log's
//    append-only row triggers), then restores the lookup data from prisma/seed-lookup.sql.
// 3. Deletes locally stored uploads (STORAGE_DRIVER=local). Objects in Supabase buckets are left; orphans are harmless.
import { readFile, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { ChainService } from '../features/chain/chain.service.js';
import { WalletService } from '../features/wallet/wallet.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { databaseHost, refuseProduction, run, SEED_RECEIPT_TIMEOUT_MS, treasuryAddress, withApp } from './context.js';

run(async () => {
  refuseProduction();
  const host = databaseHost();
  const confirm = process.argv[process.argv.indexOf('--confirm') + 1];
  if (!process.argv.includes('--confirm') || confirm !== host) {
    throw new Error(`This empties every table in the database at ${host}. Run again with --confirm ${host}`);
  }
  const treasury = treasuryAddress();

  await withApp(async (app) => {
    const prisma = app.get(PrismaService, { strict: false });
    const chain = app.get(ChainService, { strict: false });
    const wallets = app.get(WalletService, { strict: false });

    console.log(`Rescuing USDC from app wallets into the treasury ${treasury}…`);
    let rescued = 0;
    for (const wallet of await prisma.wallet.findMany({ select: { id: true, address: true } })) {
      const { trnsk } = await chain.balances(wallet.address);
      if (Number(trnsk) <= 0) continue;
      const hash = await wallets.sendFrom(wallet.id, treasury, trnsk);
      const status = await chain.waitForReceipt(hash, SEED_RECEIPT_TIMEOUT_MS);
      if (status !== 'CONFIRMED') throw new Error(`Moving ${trnsk} USDC out of ${wallet.address} ended ${status} (${hash}); nothing was deleted`);
      rescued += Number(trnsk);
      console.log(`  ${trnsk} USDC from ${wallet.address} (${hash})`);
    }
    console.log(`  ${rescued ? `${rescued.toFixed(3)} USDC moved` : 'no USDC to move'}`);

    const tables = await prisma.$queryRaw<{ tablename: string }[]>`
      SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
    await prisma.$executeRawUnsafe(`TRUNCATE ${tables.map((t) => `"public"."${t.tablename}"`).join(', ')} RESTART IDENTITY CASCADE`);
    console.log(`Emptied ${tables.length} tables.`);

    const lookup = (await readFile(new URL('../../prisma/seed-lookup.sql', import.meta.url), 'utf8'))
      .replace(/^--.*$/gm, '')
      .split(/;\s*$/m)
      .map((s) => s.trim())
      .filter(Boolean);
    for (const statement of lookup) await prisma.$executeRawUnsafe(statement);
    console.log('Restored categories and places.');
  });

  if ((process.env.STORAGE_DRIVER ?? 'local') === 'local') {
    const dir = resolve(process.env.STORAGE_LOCAL_DIR ?? './var/storage');
    await rm(dir, { recursive: true, force: true });
    console.log(`Deleted local uploads in ${dir}.`);
  }
});
