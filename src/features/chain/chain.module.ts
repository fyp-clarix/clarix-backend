import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../../config/index.js';
import { ChainService } from './chain.service.js';
import { CHAIN_DRIVER, type ChainDriver } from './chain.types.js';
import { SepoliaChainDriver } from './drivers/sepolia-chain.driver.js';

// Token transfers. Global, like storage: wallets, donations and provider orders all use ChainService.
@Global()
@Module({
  providers: [
    {
      provide: CHAIN_DRIVER,
      inject: [ConfigService],
      // Connects at start-up, so a bad RPC URL or the wrong chain stops the app here, not on the first donation.
      useFactory: async (config: ConfigService<Env, true>): Promise<ChainDriver> => {
        switch (config.get('CHAIN_DRIVER', { infer: true })) {
          case 'sepolia': {
            const driver = new SepoliaChainDriver({
              rpcUrl: config.getOrThrow('SEPOLIA_RPC_URL', { infer: true }),
              gasWalletPrivateKey: config.getOrThrow('GAS_WALLET_PRIVATE_KEY', { infer: true }),
              tokenAddress: config.get('TRNSK_TOKEN_ADDRESS', { infer: true }),
            });
            await driver.init();
            return driver;
          }
          case 'test':
            throw new Error('CHAIN_DRIVER=test: the e2e suite must override CHAIN_DRIVER with its in-memory chain');
        }
      },
    },
    ChainService,
  ],
  exports: [ChainService],
})
export class ChainModule {}
