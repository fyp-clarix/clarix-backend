import { ConflictException, Injectable } from "@nestjs/common";
import { MembershipRepository, type MemberView } from "./membership.repository.js";
import type { AccountMembership, ActiveMembership, OrganizationAccess } from "./membership.types.js";
import { AccountStatus, MembershipRole } from "../../../generated/prisma/enums.js";
import type { ListMembersQueryDto } from "./dto/list-members/list-members.dto.js";
import type { ListMembersResponseDto } from "./dto/list-members/list-members-response.dto.js";
import type { MemberResponseDto } from "./dto/member-response.dto.js";
import { Transactional } from "@nestjs-cls/transactional";
import type { AddMemberDto } from "./dto/add-member/add-member.dto.js";
import { AccountService } from "../../account/account.service.js";
import { Prisma } from "../../../generated/prisma/client.js";
import { ActivityLogService } from "../../activity-log/activity-log.service.js";

const CANNOT_ADD_MEMBER = "This account can't be added to the organization";

// Flattens the account's name and email, and sends ISO strings instead of Dates.
function toMemberResponse({ account, joinedAt, endedAt, ...membership }: MemberView): MemberResponseDto {
  return {
    ...membership,
    displayName: account.displayName,
    email: account.email,
    joinedAt: joinedAt.toISOString(),
    endedAt: endedAt?.toISOString() ?? null,
  };
}

@Injectable()
export class MembershipService {
  constructor(
    private readonly repository: MembershipRepository,
    private readonly accountService: AccountService,
    private readonly activityLogService: ActivityLogService,
  ) {}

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

  // ACTIVE members unless the query asks for INACTIVE (former members, kept as history).
  async listMembers(orgId: string, query: ListMembersQueryDto): Promise<ListMembersResponseDto> {
    const { items, total } = await this.repository.findManyByOrganization(orgId, query.status, query);

    return { items: items.map(toMemberResponse), total, limit: query.limit, offset: query.offset };
  }

  // Adds an existing ACTIVE account directly, without invitation. Every refusal (unknown email,
  // inactive account, already a member somewhere) gives the same 409, so the response does not
  // reveal which emails are registered or where they belong.
  @Transactional()
  async addMember(actor: ActiveMembership, { email, role }: AddMemberDto): Promise<MemberResponseDto> {
    const account = await this.accountService.findIdAndStatusByEmail(email);
    if (!account || account.status !== AccountStatus.ACTIVE) throw new ConflictException(CANNOT_ADD_MEMBER);

    let member: MemberView;
    try {
      member = await this.repository.createActive({
        organizationId: actor.organizationId,
        accountId: account.id,
        role,
      });
    } catch (e) {
      // OrganizationMembership_one_active_per_account: already an active member of an organization.
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw new ConflictException(CANNOT_ADD_MEMBER);
      }
      throw e;
    }

    await this.activityLogService.record({
      action: 'MEMBERSHIP_ADDED',
      actorId: actor.accountId,
      subjectType: 'OrganizationMembership',
      subjectId: member.id,
      safeAfter: {
        organizationId: actor.organizationId,
        accountId: account.id,
        role: member.role,
        status: 'ACTIVE',
      },
    });

    return toMemberResponse(member);
  }
}
