import { Module } from "@nestjs/common";
import { MembershipModule } from "./membership/membership.module.js";
import { OrganizationRepository } from "./organization.repository.js";
import { OrganizationService } from "./organization.service.js";
import { DomainEventModule } from "../domain-event/domain-event.module.js";
import { OrganizationController } from "./controllers/organization.controller.js";
import { AdminOrganizationController } from "./controllers/admin-organization.controller.js";
import { InventoryModule } from "./inventory/inventory.module.js";
import { OrganizationLogoController } from "./controllers/organization-logo.controller.js";
import { WalletModule } from "../wallet/wallet.module.js";

@Module({
  imports: [MembershipModule, DomainEventModule, InventoryModule, WalletModule],
  providers: [OrganizationService, OrganizationRepository],
  exports: [OrganizationService],
  controllers: [OrganizationController, AdminOrganizationController, OrganizationLogoController],
})
export class OrganizationModule {}
