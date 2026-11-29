import { Module } from "@nestjs/common";
import { MembershipRepository } from "./membership.repository.js";
import { MembershipService } from "./membership.service.js";
import { AccountModule } from "../../account/account.module.js";
import { DomainEventModule } from "../../domain-event/domain-event.module.js";
import { MembershipController } from "./controllers/membership.controller.js";

// Imported by OrganizationModule and by any later feature whose routes use @OrgRoles.
// Must not import OrganizationModule: dependencies go organization → membership only.
@Module({
  imports: [AccountModule, DomainEventModule],
  providers: [MembershipService, MembershipRepository],
  controllers: [MembershipController],
  exports: [MembershipService],
})
export class MembershipModule {}
