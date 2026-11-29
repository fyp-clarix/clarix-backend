import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../../config/index.js';
import { AUDIT_CHAIN_DRIVER, type AuditChainDriver } from './audit-chain.types.js';
import { SepoliaAuditChainDriver } from './drivers/sepolia-audit-chain.driver.js';

// Audit records on the ClarixAudit contract (S7). The e2e suite overrides AUDIT_CHAIN_DRIVER with its fake.
@Module({
  providers: [
    {
      provide: AUDIT_CHAIN_DRIVER,
      inject: [ConfigService],
      // Connects at start-up, so a wrong key, address or chain stops the app here, not on the first record.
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
  ],
  exports: [AUDIT_CHAIN_DRIVER],
})
export class AuditModule {}
