import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../../config/index.js';
import { AnchorRepository } from './anchor/anchor.repository.js';
import { AnchorService } from './anchor/anchor.service.js';
import { AnchorWorker } from './anchor/anchor.worker.js';
import { AUDIT_CHAIN_DRIVER, type AuditChainDriver } from './audit-chain.types.js';
import { PublicAuditController } from './controllers/public-audit.controller.js';
import { PublicMoneyTrailController } from './controllers/public-money-trail.controller.js';
import { SepoliaAuditChainDriver } from './drivers/sepolia-audit-chain.driver.js';
import { MoneyTrailRepository } from './money-trail/money-trail.repository.js';
import { MoneyTrailService } from './money-trail/money-trail.service.js';

// Transparency (S7): the activity log anchored on the ClarixAnchor contract, and the public money trail. The e2e
// suite overrides AUDIT_CHAIN_DRIVER with its fake.
@Module({
  controllers: [PublicAuditController, PublicMoneyTrailController],
  providers: [
    {
      provide: AUDIT_CHAIN_DRIVER,
      inject: [ConfigService],
      // Connects at start-up, so a wrong key, address or chain stops the app here, not on the first anchor.
      useFactory: async (config: ConfigService<Env, true>): Promise<AuditChainDriver> => {
        switch (config.get('AUDIT_CHAIN_DRIVER', { infer: true })) {
          case 'sepolia': {
            const driver = new SepoliaAuditChainDriver({
              rpcUrl: config.getOrThrow('SEPOLIA_RPC_URL', { infer: true }),
              signerPrivateKey: config.getOrThrow('AUDIT_SIGNER_PRIVATE_KEY', { infer: true }),
              contractAddress: config.get('AUDIT_CONTRACT_ADDRESS', { infer: true }),
            });
            await driver.init();
            return driver;
          }
          case 'test':
            throw new Error('AUDIT_CHAIN_DRIVER=test: the e2e suite must override AUDIT_CHAIN_DRIVER with its in-memory chain');
        }
      },
    },
    AnchorRepository,
    AnchorService,
    AnchorWorker,
    MoneyTrailRepository,
    MoneyTrailService,
  ],
  exports: [AUDIT_CHAIN_DRIVER, AnchorService, MoneyTrailService],
})
export class AuditModule {}
