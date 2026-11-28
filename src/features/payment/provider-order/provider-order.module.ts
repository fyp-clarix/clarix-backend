import { Module } from '@nestjs/common';
import { ActivityLogModule } from '../../activity-log/activity-log.module.js';
import { MembershipModule } from '../../organization/membership/membership.module.js';
import { WalletModule } from '../../wallet/wallet.module.js';
import { TransakModule } from '../transak/transak.module.js';
import { OrganizationWalletRampController } from './controllers/organization-wallet-ramp.controller.js';
import { ProviderOrderController } from './controllers/provider-order.controller.js';
import { ProviderOrderRepository } from './provider-order.repository.js';
import { ProviderOrderService } from './provider-order.service.js';
import { ProviderOrderSweeper } from './provider-order.sweeper.js';
import { TransakWebhookController } from './controllers/transak-webhook.controller.js';
import { WalletRampController } from './controllers/wallet-ramp.controller.js';

// On-ramp and off-ramp orders: creating them, Transak's reports, and the off-ramp deposit.
// MembershipModule for @OrgRoles on the organization route.
@Module({
  imports: [TransakModule, ActivityLogModule, WalletModule, MembershipModule],
  controllers: [WalletRampController, OrganizationWalletRampController, ProviderOrderController, TransakWebhookController],
  providers: [ProviderOrderRepository, ProviderOrderService, ProviderOrderSweeper],
  exports: [ProviderOrderService],
})
export class ProviderOrderModule {}
