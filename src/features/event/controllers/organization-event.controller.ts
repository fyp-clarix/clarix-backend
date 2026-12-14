import { Body, Controller, Get, Header, HttpCode, Param, Post, Query } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiParam,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { z } from 'zod';
import { CurrentMembership } from '../../organization/membership/decorators/current-membership.decorator.js';
import { OrgRoles } from '../../organization/membership/decorators/org-roles.decorator.js';
import type { ActiveMembership } from '../../organization/membership/membership.types.js';
import { type AcceptInvitationDto, acceptInvitationSchema, type ContributeStockDto, contributeStockSchema } from '../dto/accept-invitation/accept-invitation.dto.js';
import { type ListParticipationsQueryDto, listParticipationsQuerySchema } from '../dto/list-participations/list-participations.dto.js';
import {
  type ListParticipationsResponseDto,
  listParticipationsResponseSchema,
} from '../dto/list-participations/list-participations-response.dto.js';
import { type ParticipationResponseDto, participationResponseSchema } from '../dto/participation-response.dto.js';
import { EventParticipationService } from '../event-participation.service.js';

// An organization's event invitations and participations. Every route uses @OrgRoles, so these
// three responses come from SessionGuard and OrgRolesGuard. Put @OrgRoles on each method, not the class.
@Controller('organizations/:orgId/participations')
// OrgRolesGuard reads :orgId, so no handler declares it; this puts it in the OpenAPI document.
@ApiParam({ name: 'orgId', type: String, format: 'uuid', description: 'The organization' })
@ApiUnauthorizedResponse({ description: 'No valid session' })
@ApiForbiddenResponse({ description: 'Not an active member with the required role, organization not verified, or a bad Origin/CSRF token' })
@ApiNotFoundResponse({ description: 'Organization not found' })
export class OrganizationEventController {
  constructor(private readonly participationService: EventParticipationService) {}

  @Get()
  @OrgRoles()
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: listParticipationsResponseSchema })
  listParticipations(
    @CurrentMembership() actor: ActiveMembership,
    @Query({ schema: listParticipationsQuerySchema }) query: ListParticipationsQueryDto,
  ): Promise<ListParticipationsResponseDto> {
    return this.participationService.listForOrganization(actor.organizationId, query);
  }

  // A lead invitation additionally needs a LEAD_COORDINATOR; the service enforces that.
  @Post(':participationId/accept')
  @HttpCode(200)
  @OrgRoles('ORG_ADMIN', 'LEAD_COORDINATOR')
  @ApiOkResponse({ standardSchema: participationResponseSchema })
  @ApiBadRequestResponse({ description: 'Invalid body, or an inventory row that is not this organization’s' })
  @ApiConflictResponse({ description: 'Already answered, the event already has a lead or is not active, or not enough stock' })
  accept(
    @CurrentMembership() actor: ActiveMembership,
    @Param('participationId', { schema: z.uuid() }) participationId: string,
    @Body({ schema: acceptInvitationSchema }) dto: AcceptInvitationDto,
  ): Promise<ParticipationResponseDto> {
    return this.participationService.accept(actor, participationId, dto);
  }

  // More stock after accepting (2026-12-14), from the organization's own inventory, while the event is active.
  @Post(':participationId/contributions')
  @HttpCode(200)
  @OrgRoles('ORG_ADMIN', 'LEAD_COORDINATOR')
  @ApiOkResponse({ standardSchema: participationResponseSchema })
  @ApiBadRequestResponse({ description: 'Invalid body (at least one row, each once), or an inventory row that is not this organization’s' })
  @ApiConflictResponse({ description: 'The organization is not taking part, the event is not active, or not enough stock' })
  contribute(
    @CurrentMembership() actor: ActiveMembership,
    @Param('participationId', { schema: z.uuid() }) participationId: string,
    @Body({ schema: contributeStockSchema }) dto: ContributeStockDto,
  ): Promise<ParticipationResponseDto> {
    return this.participationService.contribute(actor, participationId, dto);
  }

  @Post(':participationId/decline')
  @HttpCode(200)
  @OrgRoles('ORG_ADMIN', 'LEAD_COORDINATOR')
  @ApiOkResponse({ standardSchema: participationResponseSchema })
  @ApiConflictResponse({ description: 'Already answered' })
  decline(
    @CurrentMembership() actor: ActiveMembership,
    @Param('participationId', { schema: z.uuid() }) participationId: string,
  ): Promise<ParticipationResponseDto> {
    return this.participationService.decline(actor, participationId);
  }
}
