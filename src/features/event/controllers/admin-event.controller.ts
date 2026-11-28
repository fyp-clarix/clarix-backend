import { Body, Controller, Delete, Get, Header, HttpCode, Param, Post, Put, Query, UploadedFile } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { z } from 'zod';
import { CurrentSession } from '../../auth/decorators/current-session.decorator.js';
import { Roles } from '../../auth/decorators/roles.decorator.js';
import type { AuthenticatedSession } from '../../auth/session/session.types.js';
import { type CreateEventDto, createEventSchema } from '../dto/create-event/create-event.dto.js';
import { type EventResponseDto, eventResponseSchema } from '../dto/event-response.dto.js';
import { type InviteOrganizationDto, inviteOrganizationSchema } from '../dto/invite-organization.dto.js';
import { type ListEventsQueryDto, listEventsQuerySchema } from '../dto/list-events/list-events.dto.js';
import { type ListEventsResponseDto, listEventsResponseSchema } from '../dto/list-events/list-events-response.dto.js';
import { type ParticipationResponseDto, participationResponseSchema } from '../dto/participation-response.dto.js';
import { type SetFeaturedDto, setFeaturedSchema } from '../dto/set-featured.dto.js';
import { EventService } from '../event.service.js';
import { type ImageUrlResponseDto, imageUrlResponseSchema } from '../../storage/dto/image-url-response.dto.js';
import { ImageUpload, type UploadedImage, uploadedBytes } from '../../storage/decorators/image-upload.decorator.js';


// Official events are admin-created; @Roles makes every route SYSTEM_ADMIN-only.
@Controller('admin/events')
@Roles('SYSTEM_ADMIN')
@ApiUnauthorizedResponse({ description: 'No valid session' })
@ApiForbiddenResponse({ description: 'Not a SYSTEM_ADMIN, or a bad Origin/CSRF token' })
export class AdminEventController {
  constructor(private readonly eventService: EventService) {}

  @Post()
  @ApiCreatedResponse({ standardSchema: eventResponseSchema })
  @ApiBadRequestResponse({ description: 'Invalid body' })
  createEvent(@CurrentSession() auth: AuthenticatedSession, @Body({ schema: createEventSchema }) dto: CreateEventDto): Promise<EventResponseDto> {
    return this.eventService.createEvent(auth.accountId, dto);
  }

  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: listEventsResponseSchema })
  listEvents(@Query({ schema: listEventsQuerySchema }) query: ListEventsQueryDto): Promise<ListEventsResponseDto> {
    return this.eventService.listEvents(query);
  }

  @Post(':eventId/lead-invitation')
  @ApiCreatedResponse({ standardSchema: participationResponseSchema })
  @ApiBadRequestResponse({ description: 'Unknown or unverified organization' })
  @ApiNotFoundResponse({ description: 'Event not found' })
  @ApiConflictResponse({ description: 'The event is not awaiting its lead, or already has a pending lead invitation' })
  inviteLead(
    @CurrentSession() auth: AuthenticatedSession,
    @Param('eventId', { schema: z.uuid() }) eventId: string,
    @Body({ schema: inviteOrganizationSchema }) dto: InviteOrganizationDto,
  ): Promise<ParticipationResponseDto> {
    return this.eventService.inviteLead(auth.accountId, eventId, dto.organizationId);
  }

  @Put(':eventId/featured')
  @ApiOkResponse({ standardSchema: eventResponseSchema })
  @ApiBadRequestResponse({ description: 'Invalid body' })
  @ApiNotFoundResponse({ description: 'Event not found' })
  @ApiConflictResponse({ description: 'The event is awaiting its lead or closed, or five events are already featured' })
  setFeatured(
    @CurrentSession() auth: AuthenticatedSession,
    @Param('eventId', { schema: z.uuid() }) eventId: string,
    @Body({ schema: setFeaturedSchema }) dto: SetFeaturedDto,
  ): Promise<EventResponseDto> {
    return this.eventService.setFeatured(auth.accountId, eventId, dto.featured);
  }

  @Put(':eventId/cover')
  @ImageUpload()
  @ApiOkResponse({ standardSchema: imageUrlResponseSchema })
  @ApiNotFoundResponse({ description: 'Event not found' })
  uploadCover(
    @CurrentSession() auth: AuthenticatedSession,
    @Param('eventId', { schema: z.uuid() }) eventId: string,
    @UploadedFile() file: UploadedImage,
  ): Promise<ImageUrlResponseDto> {
    return this.eventService.setCover(auth.accountId, eventId, uploadedBytes(file));
  }

  @Delete(':eventId/cover')
  @HttpCode(204)
  @ApiNoContentResponse({ description: 'Cover removed; the shared illustration shows' })
  @ApiNotFoundResponse({ description: 'Event not found' })
  async removeCover(@CurrentSession() auth: AuthenticatedSession, @Param('eventId', { schema: z.uuid() }) eventId: string): Promise<void> {
    await this.eventService.removeCover(auth.accountId, eventId);
  }
}
