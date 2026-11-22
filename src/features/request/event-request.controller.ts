import { Body, Controller, Param, Post } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { z } from 'zod';
import { CurrentSession } from '../auth/decorators/current-session.decorator.js';
import type { AuthenticatedSession } from '../auth/session/session.types.js';
import { type CreateRequestDto, createRequestSchema } from './dto/create-request.dto.js';
import { type RequestResponseDto, requestResponseSchema } from './dto/request-response.dto.js';
import { RequestService } from './request.service.js';

// Requests are created directly inside an event; there is no standalone request or later linking.
@Controller('events/:eventId/requests')
@ApiUnauthorizedResponse({ description: 'No valid session' })
export class EventRequestController {
  constructor(private readonly requestService: RequestService) {}

  @Post()
  @ApiCreatedResponse({ standardSchema: requestResponseSchema })
  @ApiBadRequestResponse({ description: 'Invalid body, unknown location, unknown or inactive category, or a unit the category does not allow' })
  @ApiForbiddenResponse({
    description: 'The system admin; for an organization request, a role other than ORG_ADMIN, LEAD_COORDINATOR or COORDINATOR, or an organization not taking part; or a bad Origin/CSRF token',
  })
  @ApiNotFoundResponse({ description: 'Event not found' })
  @ApiConflictResponse({ description: 'The event is not active, or a funds item for an organization without a wallet' })
  createRequest(
    @CurrentSession() auth: AuthenticatedSession,
    @Param('eventId', { schema: z.uuid() }) eventId: string,
    @Body({ schema: createRequestSchema }) dto: CreateRequestDto,
  ): Promise<RequestResponseDto> {
    return this.requestService.createRequest(auth, eventId, dto);
  }
}
