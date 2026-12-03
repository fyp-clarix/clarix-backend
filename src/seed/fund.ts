// Gives each demo donor the USDC their planned donations need, from the treasury (the gas wallet).
// Usage: npm run db:seed:fund (after db:seed:drive, before db:seed:donate). Run again safely: a donor who
// already holds enough is skipped.
import { ChainService } from '../features/chain/chain.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { refuseProduction, run, SEED_RECEIPT_TIMEOUT_MS, treasuryAddress, treasuryKey, withApp } from './context.js';
import { buildWorld } from './stories/world.js';

run(async () => {
  refuseProduction();
  const world = buildWorld();
  const treasury = treasuryAddress();

  await withApp(async (app) => {
    const prisma = app.get(PrismaService, { strict: false });
    const chain = app.get(ChainService, { strict: false });

    const accounts = await prisma.account.findMany({
      where: { email: { in: [...world.donorTotals.keys()] } },
      select: { email: true, personalWallet: { select: { address: true } } },
    });
    const address = new Map(accounts.map((a) => [a.email, a.personalWallet?.address]));

    const transfers: { email: string; to: string; amount: string }[] = [];
    for (const [email, total] of world.donorTotals) {
      const to = address.get(email);
      if (!to) throw new Error(`${email} has no wallet: run npm run db:seed:drive first`);
      const { trnsk } = await chain.balances(to);
      const missing = Math.round((total - Number(trnsk)) * 1000) / 1000;
      if (missing > 0) transfers.push({ email, to, amount: missing.toFixed(3) });
    }
    const needed = transfers.reduce((sum, t) => sum + Number(t.amount), 0);
    const { trnsk: available, eth } = await chain.balances(treasury);
    console.log(`Treasury ${treasury}: ${available} USDC, ${eth} ETH. ${transfers.length} donors need ${needed.toFixed(3)} USDC.`);
    if (Number(available) < needed) {
      throw new Error(`Not enough USDC in the treasury: send at least ${(needed - Number(available)).toFixed(3)} more to ${treasury}`);
    }

    // One at a time: every transfer comes from the same wallet, so its nonces must not overlap.
    for (const [index, t] of transfers.entries()) {
      const hash = await chain.sendToken(treasuryKey(), t.to, t.amount);
      const status = await chain.waitForReceipt(hash, SEED_RECEIPT_TIMEOUT_MS);
      if (status !== 'CONFIRMED') throw new Error(`Funding ${t.email} ended ${status} (${hash}); run again to continue`);
      console.log(`  ${index + 1}/${transfers.length} ${t.amount} USDC → ${t.email}`);
    }
    console.log(transfers.length ? 'Donors funded.' : 'Every donor already holds enough; nothing sent.');
  });
});
