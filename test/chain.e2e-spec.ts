import type { INestApplication } from '@nestjs/common';
import type { App } from 'supertest/types.js';
import { ChainService } from '../src/features/chain/chain.service.js';
import { CHAIN_DRIVER } from '../src/features/chain/chain.types.js';
import { WalletService } from '../src/features/wallet/wallet.service.js';
import { createTestApp, register, resetDatabase } from './e2e/helpers.js';
import type { FakeChainDriver } from './e2e/fake-chain.driver.js';

// The signing path under the in-memory chain: a custodied key decrypts back to its own address, and
// amounts convert exactly. Donations (S6) build on this.
describe('Chain and wallet signing (e2e)', () => {
  let app: INestApplication<App>;
  let chain: FakeChainDriver;
  let chainService: ChainService;
  let wallets: WalletService;

  beforeAll(async () => {
    app = await createTestApp();
    chain = app.get<FakeChainDriver>(CHAIN_DRIVER);
    chainService = app.get(ChainService);
    wallets = app.get(WalletService);
  });

  beforeEach(async () => {
    await resetDatabase(app);
    chain.reset();
  });

  afterAll(async () => {
    await app.close();
  });

  async function walletOf(email: string) {
    const account = await register(app, { email, displayName: email.split('@')[0] }).expect(201);
    return (await wallets.findByAccountId(account.body.id as string))!;
  }

  it("signs with the wallet's own decrypted key, moving exactly the amount", async () => {
    const donor = await walletOf('donor@example.com');
    const recipient = await walletOf('recipient@example.com');
    chain.fund(donor.address, chainService.toUnits('100'));

    const hash = await wallets.sendFrom(donor.id, recipient.address, '40.25');

    await expect(chainService.waitForReceipt(hash)).resolves.toBe('CONFIRMED');
    await expect(chainService.balances(donor.address)).resolves.toMatchObject({ trnsk: '59.75' });
    await expect(chainService.balances(recipient.address)).resolves.toMatchObject({ trnsk: '40.25' });
    await expect(chainService.tokenReceived(hash, recipient.address)).resolves.toBe('40.25');
  });

  it('refuses more than the balance, and more decimal places than the token has', async () => {
    const donor = await walletOf('donor@example.com');
    const recipient = await walletOf('recipient@example.com');
    chain.fund(donor.address, chainService.toUnits('1'));

    await expect(wallets.sendFrom(donor.id, recipient.address, '2')).rejects.toMatchObject({ status: 409 });
    await expect(wallets.sendFrom(donor.id, recipient.address, '0.0000000000000000001')).rejects.toMatchObject({ status: 400 });
  });

  it('reports a reverted transfer as FAILED and leaves the tokens in place', async () => {
    const donor = await walletOf('donor@example.com');
    const recipient = await walletOf('recipient@example.com');
    chain.fund(donor.address, chainService.toUnits('10'));
    chain.failNext();

    const hash = await wallets.sendFrom(donor.id, recipient.address, '5');

    await expect(chainService.waitForReceipt(hash)).resolves.toBe('FAILED');
    await expect(chainService.balances(donor.address)).resolves.toMatchObject({ trnsk: '10' });
  });
});
