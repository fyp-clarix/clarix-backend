import {
  Controller,
  Get,
  Header,
  HttpCode,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiConflictResponse,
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
import { EventAssignmentService } from '../event-assignment.service.js';

// The stock owner's side: proposals for the organization's own declared stock, and its decision.
// The coordinators decide, not the ORG_ADMIN (S4 defaults). Put @OrgRoles on each method, not the class.
@Controller('organizations/:orgId/event-assignments')
// OrgRolesGuard reads :orgId, so no handler declares it; this puts it in the OpenAPI document.
@ApiParam({
  name: 'orgId',
  type: String,
  format: 'uuid',
  description: 'The organization that owns the stock',
})
@ApiUnauthorizedResponse({ description: 'No valid session' })
@ApiForbiddenResponse({
  description:
    'Not an active member with the required role, organization not verified, or a bad Origin/CSRF token',
})
@ApiNotFoundResponse({
  description:
    'Organization not found, or a proposal for another organization’s stock',
})
export class OwnerEventAssignmentController {
  constructor(private readonly assignmentService: EventAssignmentService) {}

  @Get()
  @OrgRoles()
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: listEventAssignmentsResponseSchema })
  list(
    @CurrentMembership() actor: ActiveMembership,
    @Query({ schema: listEventAssignmentsQuerySchema })
    query: ListEventAssignmentsQueryDto,
  ): Promise<ListEventAssignmentsResponseDto> {
    return this.assignmentService.listForOwner(actor.organizationId, query);
  }

  @Post(':assignmentId/accept')
  @HttpCode(200)
  @OrgRoles('LEAD_COORDINATOR', 'COORDINATOR')
  @ApiOkResponse({ standardSchema: eventAssignmentResponseSchema })
  @ApiConflictResponse({
    description:
      'Already decided or withdrawn, the event is not active, the item is no longer open, or the item no longer needs this much or the stock has run short',
  })
  accept(
    @CurrentMembership() actor: ActiveMembership,
    @Param('assignmentId', { schema: z.uuid() }) assignmentId: string,
  ): Promise<EventAssignmentResponseDto> {
    return this.assignmentService.accept(actor, assignmentId);
  }

  @Post(':assignmentId/reject')
  @HttpCode(200)
  @OrgRoles('LEAD_COORDINATOR', 'COORDINATOR')
  @ApiOkResponse({ standardSchema: eventAssignmentResponseSchema })
  @ApiConflictResponse({ description: 'Already decided or withdrawn' })
  reject(
    @CurrentMembership() actor: ActiveMembership,
    @Param('assignmentId', { schema: z.uuid() }) assignmentId: string,
  ): Promise<EventAssignmentResponseDto> {
    return this.assignmentService.reject(actor, assignmentId);
  }
}
