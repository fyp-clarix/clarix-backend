import { Module } from '@nestjs/common';
import { DomainEventModule } from '../domain-event/domain-event.module.js';
import { WalletModule } from '../wallet/wallet.module.js';
import { DonationController } from './controllers/donation.controller.js';
import { DonationRepository } from './donation.repository.js';
import { DonationService } from './donation.service.js';
import { DonationSweeper } from './donation.sweeper.js';
import { RequestDonationController } from './controllers/request-donation.controller.js';

// Donations to funds items (S6). Receipts are read by the request feature with each item's progress.
@Module({
  imports: [WalletModule, DomainEventModule],
  controllers: [RequestDonationController, DonationController],
  providers: [DonationService, DonationRepository, DonationSweeper],
  exports: [DonationService],
})
export class DonationModule {}
