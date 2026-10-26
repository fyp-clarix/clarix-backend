import { Module } from '@nestjs/common';
import { WalletService } from './wallet.service.js';
import { WalletRepository } from './wallet.repository.js';

@Module({
  providers: [WalletService, WalletRepository],
  exports: [WalletService],
})
export class WalletModule {}
