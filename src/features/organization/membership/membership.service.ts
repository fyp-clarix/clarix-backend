import { ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { MembershipRepository, type MemberView } from "./membership.repository.js";
import type { AccountMembership, ActiveMembership, OrganizationAccess } from "./membership.types.js";
import { StorageService } from "../../storage/storage.service.js";
import { AccountStatus, MembershipRole } from "../../../generated/prisma/enums.js";
import type { ListMembersQueryDto } from "./dto/list-members/list-members.dto.js";
import type { ListMembersResponseDto } from "./dto/list-members/list-members-response.dto.js";
import type { MemberResponseDto } from "./dto/member-response.dto.js";
import { Transactional } from "@nestjs-cls/transactional";
import type { AddMemberDto } from "./dto/add-member/add-member.dto.js";
import type { UpdateMemberDto } from "./dto/update-member/update-member.dto.js";
import { AccountService } from "../../account/account.service.js";
import { Prisma } from "../../../generated/prisma/client.js";
import { DomainEventService } from "../../domain-event/domain-event.service.js";
import { NoticeContext } from "../../notification/notice-context.js";
import type { NotifySpecInput } from "../../notification/notification.service.js";
import { recipients } from "../../notification/recipients.js";

const CANNOT_ADD_MEMBER = "This account can't be added to the organization";
const LAST_ORG_ADMIN = "An organization needs at least one active ORG_ADMIN";
const NOT_ACTIVE = "Only an ACTIVE membership can be changed";

// Flattens the account's name and email, and sends ISO strings instead of Dates.
function toMemberResponse({ account, joinedAt, endedAt, ...membership }: MemberView, media: (key: string | null) => string | null): MemberResponseDto {
  return {
    ...membership,
    displayName: account.displayName,
    email: account.email,
    avatarUrl: media(account.avatarKey),
    joinedAt: joinedAt.toISOString(),
    endedAt: endedAt?.toISOString() ?? null,
  };
}

@Injectable()
export class MembershipService {
  constructor(
    private readonly repository: MembershipRepository,
    private readonly accountService: AccountService,
    private readonly domainEvents: DomainEventService,
    private readonly storage: StorageService,
    private readonly notices: NoticeContext,
  ) {}

  private readonly media = (key: string | null) => this.storage.mediaUrl(key);

  // null when the account has no ACTIVE membership.
  async findActiveByAccountId(accountId: string): Promise<AccountMembership | null> {
    const membership = await this.repository.findActiveByAccountId(accountId);
    if (!membership) return null;

    return {
      organizationId: membership.organization.id,
      organizationName: membership.organization.name,
      organizationLogoUrl: this.storage.mediaUrl(membership.organization.logoKey),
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

    return { items: items.map((member) => toMemberResponse(member, this.media)), total, limit: query.limit, offset: query.offset };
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

    await this.domainEvents.emit({
      log: {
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
      },
      notify: await this.memberNotices(actor.organizationId, member, { type: 'MEMBERSHIP_ADDED', role: member.role }),
    });

    return toMemberResponse(member, this.media);
  }

  // Changes role and/or volunteer capability. Unchanged fields are left alone and not logged;
  // a request that changes nothing returns the member as it is.
  @Transactional()
  async updateMember(
    actor: ActiveMembership,
    membershipId: string,
    { role, volunteerEnabled }: UpdateMemberDto,
  ): Promise<MemberResponseDto> {
    // Lock before reading, so a concurrent demotion cannot slip between the check and the update.
    const activeAdmins = role === undefined ? [] : await this.repository.lockActiveOrgAdmins(actor.organizationId);
    const member = await this.findMember(actor.organizationId, membershipId);
    if (member.status !== "ACTIVE") throw new ConflictException(NOT_ACTIVE);

    const roleChanged = role !== undefined && role !== member.role;
    const volunteerChanged = volunteerEnabled !== undefined && volunteerEnabled !== member.volunteerEnabled;
    if (!roleChanged && !volunteerChanged) return toMemberResponse(member, this.media);

    if (roleChanged && member.role === MembershipRole.ORG_ADMIN && isOnlyAdmin(activeAdmins, member.id)) {
      throw new ConflictException(LAST_ORG_ADMIN);
    }

    const updated = await this.repository.updateIfActive(member.id, {
      ...(roleChanged && { role }),
      ...(volunteerChanged && { volunteerEnabled }),
    });
    if (!updated) throw new ConflictException(NOT_ACTIVE);

    // One request may write two rows; a shared id ties them together.
    const correlationId = roleChanged && volunteerChanged ? randomUUID() : undefined;
    const base = {
      actorId: actor.accountId,
      subjectType: "OrganizationMembership" as const,
      subjectId: member.id,
      correlationId,
    };

    if (roleChanged) {
      await this.domainEvents.emit({
        log: {
          ...base,
          action: "MEMBERSHIP_ROLE_CHANGED",
          safeBefore: { role: member.role },
          safeAfter: { role },
        },
        notify: await this.memberNotices(actor.organizationId, member, { type: "MEMBERSHIP_ROLE_CHANGED", role: role! }),
      });
    }
    if (volunteerChanged) {
      await this.domainEvents.emit({
        log: {
          ...base,
          action: "MEMBERSHIP_VOLUNTEER_CHANGED",
          safeBefore: { volunteerEnabled: member.volunteerEnabled },
          safeAfter: { volunteerEnabled },
        },
        notify: await this.memberNotices(actor.organizationId, member, { type: "VOLUNTEER_STATUS_CHANGED", volunteerEnabled: volunteerEnabled! }),
      });
    }

    return toMemberResponse(await this.findMember(actor.organizationId, member.id), this.media);
  }

  // ACTIVE → INACTIVE, keeping the row as history. An ORG_ADMIN may deactivate themselves
  // only while another active ORG_ADMIN remains.
  @Transactional()
  async deactivateMember(actor: ActiveMembership, membershipId: string): Promise<void> {
    const activeAdmins = await this.repository.lockActiveOrgAdmins(actor.organizationId);
    const member = await this.findMember(actor.organizationId, membershipId);
    if (member.status !== "ACTIVE") throw new ConflictException(NOT_ACTIVE);

    if (member.role === MembershipRole.ORG_ADMIN && isOnlyAdmin(activeAdmins, member.id)) {
      throw new ConflictException(LAST_ORG_ADMIN);
    }

    if (!(await this.repository.deactivateIfActive(member.id))) throw new ConflictException(NOT_ACTIVE);

    await this.domainEvents.emit({
      log: {
        action: "MEMBERSHIP_DEACTIVATED",
        actorId: actor.accountId,
        subjectType: "OrganizationMembership",
        subjectId: member.id,
        safeBefore: { status: "ACTIVE" },
        safeAfter: { status: "INACTIVE" },
      },
      notify: await this.memberNotices(actor.organizationId, member, { type: "MEMBERSHIP_DEACTIVATED" }),
    });
  }

  // The member hears of a change to their own membership, and the organization's other ORG_ADMINs of any change.
  private async memberNotices(
    organizationId: string,
    member: MemberView,
    change:
      | { type: "MEMBERSHIP_ADDED" | "MEMBERSHIP_ROLE_CHANGED"; role: MembershipRole }
      | { type: "MEMBERSHIP_DEACTIVATED" }
      | { type: "VOLUNTEER_STATUS_CHANGED"; volunteerEnabled: boolean },
  ): Promise<NotifySpecInput[]> {
    const { name: organizationName } = await this.notices.organization(organizationId);
    const subject = { subjectType: "Organization", subjectId: organizationId } as const;
    const role = "role" in change ? change.role : null;
    const volunteerEnabled = "volunteerEnabled" in change ? change.volunteerEnabled : null;
    const toMember = { ...subject, to: [recipients.account(member.accountId)] };
    const own: NotifySpecInput =
      change.type === "MEMBERSHIP_DEACTIVATED"
        ? { ...toMember, type: change.type, params: { organizationName } }
        : change.type === "VOLUNTEER_STATUS_CHANGED"
          ? { ...toMember, type: change.type, params: { organizationName, volunteerEnabled: change.volunteerEnabled } }
          : { ...toMember, type: change.type, params: { organizationName, role: change.role } };
    const adminChange = { MEMBERSHIP_ADDED: "ADDED", MEMBERSHIP_ROLE_CHANGED: "ROLE_CHANGED", MEMBERSHIP_DEACTIVATED: "DEACTIVATED", VOLUNTEER_STATUS_CHANGED: "VOLUNTEER_CHANGED" } as const;
    return [
      own,
      {
        ...subject,
        type: "MEMBERSHIP_CHANGED",
        to: [recipients.roles(organizationId, "ORG_ADMIN")],
        params: { memberName: member.account.displayName, change: adminChange[change.type], role, volunteerEnabled },
      },
    ];
  }

  // Scoped to the actor's organization: another organization's membership id is a 404.
  private async findMember(organizationId: string, membershipId: string): Promise<MemberView> {
    const member = await this.repository.findInOrganization(membershipId, organizationId);
    if (!member) throw new NotFoundException("Member not found");
    return member;
  }
}

function isOnlyAdmin(activeAdminIds: string[], membershipId: string): boolean {
  return activeAdminIds.length === 1 && activeAdminIds[0] === membershipId;
}
