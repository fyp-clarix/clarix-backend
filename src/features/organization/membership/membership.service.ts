import { Injectable } from "@nestjs/common";
import { MembershipRepository } from "./membership.repository.js";
import type { AccountMembership, OrganizationAccess } from "./membership.types.js";
import { MembershipRole } from "../../../generated/prisma/enums.js";

@Injectable()
export class MembershipService {
  constructor(private readonly repository: MembershipRepository) {}

  // null when the account has no ACTIVE membership.
  async findActiveByAccountId(accountId: string): Promise<AccountMembership | null> {
    const membership = await this.repository.findActiveByAccountId(accountId);
    if (!membership) return null;

    return {
      organizationId: membership.organization.id,
      organizationName: membership.organization.name,
      role: membership.role,
      volunteerEnabled: membership.volunteerEnabled,
    };
  }

  // null when the organization does not exist.
  async findOrganizationAccess(organizationId: string, accountId: string): Promise<OrganizationAccess | null> {
    const organization = await this.repository.findOrganizationAccess(organizationId, accountId);
    if (!organization) return null;

    const [membership] = organization.memberships;
    return {
      verificationStatus: organization.verificationStatus,
      membership: membership ? { ...membership, accountId, organizationId } : null,
    };
  }

  createOrgAdmin(organizationId: string, accountId: string) {
    return this.repository.createActive({
      organizationId,
      accountId,
      role: MembershipRole.ORG_ADMIN,
    });
  }
}
