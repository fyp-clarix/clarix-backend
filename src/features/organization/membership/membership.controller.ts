import { Body, Controller, Get, Header, Post, Query } from "@nestjs/common";
import {
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiUnauthorizedResponse,
} from "@nestjs/swagger";
import { MembershipService } from "./membership.service.js";
import { OrgRoles } from "./decorators/org-roles.decorator.js";
import { CurrentMembership } from "./decorators/current-membership.decorator.js";
import type { ActiveMembership } from "./membership.types.js";
import { type AddMemberDto, addMemberSchema } from "./dto/add-member/add-member.dto.js";
import { type MemberResponseDto, memberResponseSchema } from "./dto/member-response.dto.js";
import { type ListMembersQueryDto, listMembersQuerySchema } from "./dto/list-members/list-members.dto.js";
import { type ListMembersResponseDto, listMembersResponseSchema } from "./dto/list-members/list-members-response.dto.js";

// Every route uses @OrgRoles, so these three responses come from SessionGuard and OrgRolesGuard.
// Put @OrgRoles on each method, not the class: on both it would attach the guard twice.
@Controller('organizations/:orgId/members')
@ApiUnauthorizedResponse({ description: 'No valid session' })
@ApiForbiddenResponse({ description: 'Not an active member with the required role, organization not verified, or a bad Origin/CSRF token' })
@ApiNotFoundResponse({ description: 'Organization not found' })
export class MembershipController {
  constructor(
    private readonly membershipService: MembershipService,
  ) {}

  @Get()
  @OrgRoles()
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: listMembersResponseSchema })
  listMembers(
    @CurrentMembership() actor: ActiveMembership,
    @Query({ schema: listMembersQuerySchema }) query: ListMembersQueryDto,
  ): Promise<ListMembersResponseDto> {
    return this.membershipService.listMembers(actor.organizationId, query);
  }

  @Post()
  @OrgRoles('ORG_ADMIN')
  @ApiCreatedResponse({ standardSchema: memberResponseSchema })
  @ApiConflictResponse({ description: "This account can't be added to the organization" })
  addMember(
    @CurrentMembership() actor: ActiveMembership,
    @Body({ schema: addMemberSchema }) dto: AddMemberDto,
  ): Promise<MemberResponseDto> {
    return this.membershipService.addMember(actor, dto);
  }
}
