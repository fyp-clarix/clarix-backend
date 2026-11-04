import { applyDecorators, SetMetadata, UseGuards } from "@nestjs/common";
import type { MembershipRole } from "../../../../generated/prisma/enums.js";
import { ORG_ROLES_KEY, OrgRolesGuard } from "../guards/org-roles.guard.js";

export const OrgRoles = (...orgRoles: MembershipRole[]) =>
  applyDecorators(SetMetadata(ORG_ROLES_KEY, orgRoles), UseGuards(OrgRolesGuard));
