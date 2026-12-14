import { Controller, Get, Header, Param } from '@nestjs/common';
import {
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiParam,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { z } from 'zod';
import { Roles } from '../../auth/decorators/roles.decorator.js';
import { CurrentMembership } from '../../organization/membership/decorators/current-membership.decorator.js';
import { OrgRoles } from '../../organization/membership/decorators/org-roles.decorator.js';
import type { ActiveMembership } from '../../organization/membership/membership.types.js';
import {
  type EventCoordinationReportDto,
  eventCoordinationReportSchema,
} from '../dto/report.dto.js';
import { ReportService } from '../report.service.js';

// R1: the event coordination report, for the lead organization's ORG_ADMINs and LEAD_COORDINATORs.
@Controller('organizations/:orgId/events/:eventId/report')
@ApiParam({
  name: 'orgId',
  type: String,
  format: 'uuid',
  description: 'The lead organization',
})
@ApiUnauthorizedResponse({ description: 'No valid session' })
export class EventReportController {
  constructor(private readonly reportService: ReportService) {}

  @Get()
  @OrgRoles('ORG_ADMIN', 'LEAD_COORDINATOR')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: eventCoordinationReportSchema })
  @ApiForbiddenResponse({
    description:
      'Not an ORG_ADMIN or LEAD_COORDINATOR, or not the event’s lead organization',
  })
  @ApiNotFoundResponse({ description: 'Event not found' })
  get(
    @CurrentMembership() actor: ActiveMembership,
    @Param('eventId', { schema: z.uuid() }) eventId: string,
  ): Promise<EventCoordinationReportDto> {
    return this.reportService.eventCoordination(eventId, actor.organizationId);
  }
}

// R1 for the system admin, for any event.
@Controller('admin/events/:eventId/report')
@Roles('SYSTEM_ADMIN')
@ApiUnauthorizedResponse({ description: 'No valid session' })
@ApiForbiddenResponse({ description: 'Not the system admin' })
export class AdminEventReportController {
  constructor(private readonly reportService: ReportService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: eventCoordinationReportSchema })
  @ApiNotFoundResponse({ description: 'Event not found' })
  get(
    @Param('eventId', { schema: z.uuid() }) eventId: string,
  ): Promise<EventCoordinationReportDto> {
    return this.reportService.eventCoordination(eventId, null);
  }
}
