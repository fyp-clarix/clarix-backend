import { Module } from '@nestjs/common';
import { MembershipModule } from '../organization/membership/membership.module.js';
import { OrganizationWalletController } from './controllers/organization-wallet.controller.js';
import { WalletController } from './controllers/wallet.controller.js';
import { WalletRepository } from './wallet.repository.js';
import { WalletService } from './wallet.service.js';

// MembershipModule for @OrgRoles on the organization wallet route.
@Module({
  imports: [MembershipModule],
  providers: [WalletService, WalletRepository],
  controllers: [WalletController, OrganizationWalletController],
  exports: [WalletService],
})
export class WalletModule {}
