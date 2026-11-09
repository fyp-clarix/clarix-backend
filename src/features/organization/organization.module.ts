import { Module } from "@nestjs/common";
import { MembershipModule } from "./membership/membership.module.js";
import { OrganizationRepository } from "./organization.repository.js";

@Module({
  imports: [MembershipModule],
  providers: [OrganizationRepository],
  exports: [],
})
export class OrganizationModule {}
