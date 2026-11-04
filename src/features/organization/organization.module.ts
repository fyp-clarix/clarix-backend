import { Module } from "@nestjs/common";
import { MembershipModule } from "./membership/membership.module.js";

@Module({
  imports: [MembershipModule],
  providers: [],
  exports: [],
})
export class OrganizationModule {}
