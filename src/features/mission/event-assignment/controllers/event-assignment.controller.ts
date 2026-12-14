import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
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
import { CurrentMembership } from '../../../organization/membership/decorators/current-membership.decorator.js';
import { OrgRoles } from '../../../organization/membership/decorators/org-roles.decorator.js';
import type { ActiveMembership } from '../../../organization/membership/membership.types.js';
import {
  type EventAssignmentResponseDto,
  eventAssignmentResponseSchema,
  type ListEventAssignmentsQueryDto,
  listEventAssignmentsQuerySchema,
  type ListEventAssignmentsResponseDto,
  listEventAssignmentsResponseSchema,
} from '../dto/event-assignment-response.dto.js';
import {
  type ProposeEventAssignmentDto,
  proposeEventAssignmentSchema,
} from '../dto/propose-event-assignment.dto.js';
import { EventAssignmentService } from '../event-assignment.service.js';

// The lead organization's side: proposing portions of declared stock for the event's request items.
// The event's lead acts through its role holders, so the route names the organization for @OrgRoles
// and the service checks it leads the event. Put @OrgRoles on each method, not the class.
@Controller('organizations/:orgId/events/:eventId/assignments')
// OrgRolesGuard reads :orgId, so no handler declares it; this puts it in the OpenAPI document.
@ApiParam({
  name: 'orgId',
  type: String,
  format: 'uuid',
  description: 'The lead organization',
})
@ApiUnauthorizedResponse({ description: 'No valid session' })
@ApiForbiddenResponse({
  description:
    "Not an active member with the required role, organization not verified or not the event's lead, or a bad Origin/CSRF token",
})
@ApiNotFoundResponse({ description: 'Organization or event not found' })
export class EventAssignmentController {
  constructor(private readonly assignmentService: EventAssignmentService) {}

  @Post()
  @OrgRoles('LEAD_COORDINATOR', 'COORDINATOR')
  @ApiCreatedResponse({ standardSchema: eventAssignmentResponseSchema })
  @ApiBadRequestResponse({
    description:
      'Invalid body; stock or item not in this event; stock no longer available; a funds item, a closed item, or a category or unit that does not match',
  })
  @ApiConflictResponse({
    description:
      'The event is not active, or the quantity is more than the item still needs or the stock has left',
  })
  propose(
    @CurrentMembership() actor: ActiveMembership,
    @Param('eventId', { schema: z.uuid() }) eventId: string,
    @Body({ schema: proposeEventAssignmentSchema })
    dto: ProposeEventAssignmentDto,
  ): Promise<EventAssignmentResponseDto> {
    return this.assignmentService.propose(actor, eventId, dto);
  }

  @Get()
  @OrgRoles()
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: listEventAssignmentsResponseSchema })
  list(
    @CurrentMembership() actor: ActiveMembership,
    @Param('eventId', { schema: z.uuid() }) eventId: string,
    @Query({ schema: listEventAssignmentsQuerySchema })
    query: ListEventAssignmentsQueryDto,
  ): Promise<ListEventAssignmentsResponseDto> {
    return this.assignmentService.listForEvent(actor, eventId, query);
  }

  @Post(':assignmentId/withdraw')
  @HttpCode(200)
  @OrgRoles('LEAD_COORDINATOR', 'COORDINATOR')
  @ApiOkResponse({ standardSchema: eventAssignmentResponseSchema })
  @ApiConflictResponse({
    description:
      'The event is not active, or the proposal was already decided or withdrawn',
  })
  withdraw(
    @CurrentMembership() actor: ActiveMembership,
    @Param('eventId', { schema: z.uuid() }) eventId: string,
    @Param('assignmentId', { schema: z.uuid() }) assignmentId: string,
  ): Promise<EventAssignmentResponseDto> {
    return this.assignmentService.withdraw(actor, eventId, assignmentId);
  }
}
