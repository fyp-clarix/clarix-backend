import {
  Body,
  Controller,
  Get,
  Header,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCreatedResponse,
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
  type MissionResponseDto,
  missionResponseSchema,
} from '../dto/mission-response.dto.js';
import { MissionService } from '../mission.service.js';
import {
  type OfferVolunteerDto,
  offerVolunteerSchema,
} from '../volunteer-assignment/dto/offer-volunteer.dto.js';
import { VolunteerAssignmentService } from '../volunteer-assignment/volunteer-assignment.service.js';

// The contributing organization's missions: the portions of its stock that were accepted, and offering
// them to its own volunteers. Put @OrgRoles on each method, not the class.
@Controller('organizations/:orgId/missions')
// OrgRolesGuard reads :orgId, so no handler declares it; this puts it in the OpenAPI document.
@ApiParam({
  name: 'orgId',
  type: String,
  format: 'uuid',
  description: 'The contributing organization',
})
@ApiUnauthorizedResponse({ description: 'No valid session' })
@ApiForbiddenResponse({
  description:
    'Not an active member with the required role, organization not verified, or a bad Origin/CSRF token',
})
@ApiNotFoundResponse({
  description: 'Organization not found, or a mission of another organization',
})
export class OrganizationMissionController {
  constructor(
    private readonly missionService: MissionService,
    private readonly volunteerService: VolunteerAssignmentService,
  ) {}

  @Get()
  @OrgRoles()
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: listMissionsResponseSchema })
  list(
    @CurrentMembership() actor: ActiveMembership,
    @Query({ schema: listMissionsQuerySchema }) query: ListMissionsQueryDto,
  ): Promise<ListMissionsResponseDto> {
    return this.missionService.listForOrganization(actor, query);
  }

  @Post(':missionId/volunteers')
  @OrgRoles('LEAD_COORDINATOR', 'COORDINATOR')
  @ApiCreatedResponse({ standardSchema: missionResponseSchema })
  @ApiBadRequestResponse({
    description:
      'Invalid body, or not an active, volunteer-enabled member of this organization',
  })
  @ApiConflictResponse({
    description:
      'The mission is not open, the member was already offered it, or it already has all the volunteers it needs',
  })
  offer(
    @CurrentMembership() actor: ActiveMembership,
    @Param('missionId', { schema: z.uuid() }) missionId: string,
    @Body({ schema: offerVolunteerSchema }) dto: OfferVolunteerDto,
  ): Promise<MissionResponseDto> {
    return this.volunteerService.offer(actor, missionId, dto);
  }
}
