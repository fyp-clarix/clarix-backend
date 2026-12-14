import { Controller, Get, Header, Param, Query } from '@nestjs/common';
import {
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
import {
  type ListMissionsQueryDto,
  listMissionsQuerySchema,
  type ListMissionsResponseDto,
  listMissionsResponseSchema,
} from '../dto/mission-response.dto.js';
import { MissionService } from '../mission.service.js';

// The lead organization's view of every portion in its event, beside its proposals
// (/organizations/{orgId}/events/{eventId}/assignments). Put @OrgRoles on each method, not the class.
@Controller('organizations/:orgId/events/:eventId/missions')
// OrgRolesGuard reads :orgId, so no handler declares it; this puts it in the OpenAPI document.
@ApiParam({
  name: 'orgId',
  type: String,
  format: 'uuid',
  description:
    'An organization taking part: the lead sees every mission, others their own',
})
@ApiUnauthorizedResponse({ description: 'No valid session' })
export class EventMissionController {
  constructor(private readonly missionService: MissionService) {}

  @Get()
  @OrgRoles()
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: listMissionsResponseSchema })
  @ApiForbiddenResponse({
    description:
      'Not an active member, organization not verified, or the organization is not taking part in the event',
  })
  @ApiNotFoundResponse({ description: 'Organization or event not found' })
  list(
    @CurrentMembership() actor: ActiveMembership,
    @Param('eventId', { schema: z.uuid() }) eventId: string,
    @Query({ schema: listMissionsQuerySchema }) query: ListMissionsQueryDto,
  ): Promise<ListMissionsResponseDto> {
    return this.missionService.listForEvent(actor, eventId, query);
  }
}
