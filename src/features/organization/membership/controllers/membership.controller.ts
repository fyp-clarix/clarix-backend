import { Body, Controller, Get, Header, HttpCode, Param, Patch, Post, Query } from "@nestjs/common";
import {
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiParam,
  ApiUnauthorizedResponse,
} from "@nestjs/swagger";
import { z } from "zod";
import { MembershipService } from "../membership.service.js";
import { OrgRoles } from "../decorators/org-roles.decorator.js";
import { CurrentMembership } from "../decorators/current-membership.decorator.js";
import type { ActiveMembership } from "../membership.types.js";
import { type AddMemberDto, addMemberSchema } from "../dto/add-member/add-member.dto.js";
import { type MemberResponseDto, memberResponseSchema } from "../dto/member-response.dto.js";
import { type ListMembersQueryDto, listMembersQuerySchema } from "../dto/list-members/list-members.dto.js";
import { type ListMembersResponseDto, listMembersResponseSchema } from "../dto/list-members/list-members-response.dto.js";
import { type UpdateMemberDto, updateMemberSchema } from "../dto/update-member/update-member.dto.js";

// Every route uses @OrgRoles, so these three responses come from SessionGuard and OrgRolesGuard.
// Put @OrgRoles on each method, not the class: on both it would attach the guard twice.
@Controller('organizations/:orgId/members')
// OrgRolesGuard reads :orgId, so no handler declares it; this puts it in the OpenAPI document.
@ApiParam({ name: 'orgId', type: String, format: 'uuid', description: 'The organization' })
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

  @Patch(':membershipId')
  @OrgRoles('ORG_ADMIN')
  @ApiOkResponse({ standardSchema: memberResponseSchema })
  @ApiNotFoundResponse({ description: 'Organization, or a member of it, not found' })
  @ApiConflictResponse({ description: 'Membership not ACTIVE, or it would leave the organization without an ORG_ADMIN' })
  updateMember(
    @CurrentMembership() actor: ActiveMembership,
    @Param('membershipId', { schema: z.uuid() }) membershipId: string,
    @Body({ schema: updateMemberSchema }) dto: UpdateMemberDto,
  ): Promise<MemberResponseDto> {
    return this.membershipService.updateMember(actor, membershipId, dto);
  }

  @Post(':membershipId/deactivate')
  @OrgRoles('ORG_ADMIN')
  @HttpCode(204)
  @ApiNoContentResponse({ description: 'Membership deactivated; the row is kept as history' })
  @ApiNotFoundResponse({ description: 'Organization, or a member of it, not found' })
  @ApiConflictResponse({ description: 'Membership not ACTIVE, or it is the last active ORG_ADMIN' })
  async deactivateMember(
    @CurrentMembership() actor: ActiveMembership,
    @Param('membershipId', { schema: z.uuid() }) membershipId: string,
  ): Promise<void> {
    await this.membershipService.deactivateMember(actor, membershipId);
  }
}
