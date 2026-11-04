import { Module } from "@nestjs/common";
import { MembershipRepository } from "./membership.repository.js";
import { MembershipService } from "./membership.service.js";

// Imported by OrganizationModule and by any later feature whose routes use @OrgRoles.
// Must not import OrganizationModule: dependencies go organization → membership only.
@Module({
  providers: [MembershipService, MembershipRepository],
  exports: [MembershipService],
})
export class MembershipModule {}
