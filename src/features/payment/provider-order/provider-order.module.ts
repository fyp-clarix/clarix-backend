import { Module } from '@nestjs/common';
import { DomainEventModule } from '../../domain-event/domain-event.module.js';
import { MembershipModule } from '../../organization/membership/membership.module.js';
import { WalletModule } from '../../wallet/wallet.module.js';
import { TransakModule } from '../transak/transak.module.js';
import { OrganizationWalletRampController } from './controllers/organization-wallet-ramp.controller.js';
import { ProviderOrderRepository } from './provider-order.repository.js';
import { ProviderOrderService } from './provider-order.service.js';
import { ProviderOrderSweeper } from './provider-order.sweeper.js';
import { TransakWebhookController } from './controllers/transak-webhook.controller.js';
import { WalletRampController } from './controllers/wallet-ramp.controller.js';

// On-ramp and off-ramp orders: creating them, Transak's reports, and the off-ramp deposit.
// MembershipModule for @OrgRoles on the organization route.
@Module({
  imports: [TransakModule, DomainEventModule, WalletModule, MembershipModule],
  controllers: [WalletRampController, OrganizationWalletRampController, TransakWebhookController],
  providers: [ProviderOrderRepository, ProviderOrderService, ProviderOrderSweeper],
  exports: [ProviderOrderService],
})
export class ProviderOrderModule {}
