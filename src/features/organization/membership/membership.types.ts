import type { MembershipRole, VerificationStatus } from "../../../generated/prisma/enums.js";
import type { AuthenticatedRequest } from "../../auth/session/session.types.js";

// The caller's ACTIVE membership in the route's organization, set by OrgRolesGuard.
export type ActiveMembership = {
  id: string;
  accountId: string;
  organizationId: string;
  role: MembershipRole;
  volunteerEnabled: boolean;
}

// The signed-in account's own ACTIVE membership, as shown by GET /auth/me.
export type AccountMembership = {
  organizationId: string;
  organizationName: string;
  organizationLogoUrl: string | null;
  role: MembershipRole;
  volunteerEnabled: boolean;
}

// What OrgRolesGuard needs to decide: the organization's status and the caller's ACTIVE membership, if any.
export type OrganizationAccess = {
  verificationStatus: VerificationStatus;
  membership: ActiveMembership | null;
}

export type OrgRequest = AuthenticatedRequest & { membership?: ActiveMembership };
