import { Module } from "@nestjs/common";
import { MembershipModule } from "./membership/membership.module.js";
import { OrganizationRepository } from "./organization.repository.js";
import { OrganizationService } from "./organization.service.js";
import { ActivityLogModule } from "../activity-log/activity-log.module.js";
import { OrganizationController } from "./organization.controller.js";
import { AdminOrganizationController } from "./admin-organization.controller.js";
import { InventoryModule } from "./inventory/inventory.module.js";

@Module({
  imports: [MembershipModule, ActivityLogModule, InventoryModule],
  providers: [OrganizationService, OrganizationRepository],
  controllers: [OrganizationController, AdminOrganizationController],
})
export class OrganizationModule {}
