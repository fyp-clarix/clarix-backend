import { Body, Controller, Get, Header, Param, Post } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { z } from 'zod';
import { CurrentSession } from '../../auth/decorators/current-session.decorator.js';
import type { AuthenticatedSession } from '../../auth/session/session.types.js';
import { type EventDetailResponseDto, eventDetailResponseSchema } from '../dto/event-detail-response.dto.js';
import { type InviteOrganizationDto, inviteOrganizationSchema } from '../dto/invite-organization.dto.js';
import { type ParticipationResponseDto, participationResponseSchema } from '../dto/participation-response.dto.js';
import { EventService } from '../event.service.js';

// One event, for the people involved in it. Each route checks its own access in the service:
// event access depends on the event's participations, which a route guard can't see.
@Controller('events')
@ApiUnauthorizedResponse({ description: 'No valid session' })
export class EventController {
  constructor(private readonly eventService: EventService) {}

  @Get(':eventId')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: eventDetailResponseSchema })
  @ApiNotFoundResponse({ description: 'No such event, or the caller is neither the system admin nor in an invited or participating organization' })
  getEvent(@CurrentSession() auth: AuthenticatedSession, @Param('eventId', { schema: z.uuid() }) eventId: string): Promise<EventDetailResponseDto> {
    return this.eventService.getEventDetail(auth, eventId);
  }

  @Post(':eventId/participants')
  @ApiCreatedResponse({ standardSchema: participationResponseSchema })
  @ApiBadRequestResponse({ description: 'Unknown or unverified organization' })
  @ApiForbiddenResponse({ description: "Not an active LEAD_COORDINATOR of the event's lead organization, or a bad Origin/CSRF token" })
  @ApiConflictResponse({ description: 'The event is not active, or the organization is already invited or taking part' })
  inviteParticipant(
    @CurrentSession() auth: AuthenticatedSession,
    @Param('eventId', { schema: z.uuid() }) eventId: string,
    @Body({ schema: inviteOrganizationSchema }) dto: InviteOrganizationDto,
  ): Promise<ParticipationResponseDto> {
    return this.eventService.inviteParticipant(auth.accountId, eventId, dto.organizationId);
  }
}
