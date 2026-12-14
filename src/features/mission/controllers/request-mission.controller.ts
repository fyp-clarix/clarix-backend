import { Controller, Get, Header, Param } from '@nestjs/common';
import {
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { z } from 'zod';
import { CurrentSession } from '../../auth/decorators/current-session.decorator.js';
import type { AuthenticatedSession } from '../../auth/session/session.types.js';
import {
  type RequestMissionsResponseDto,
  requestMissionsResponseSchema,
} from '../dto/mission-response.dto.js';
import { MissionService } from '../mission.service.js';

// The portions of one request, for its requester to follow and cancel. The same people who see the
// managing request view (/requests/{requestId}) see this; anyone else gets 404.
@Controller('requests/:requestId/missions')
@ApiUnauthorizedResponse({ description: 'No valid session' })
export class RequestMissionController {
  constructor(private readonly missionService: MissionService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: requestMissionsResponseSchema })
  @ApiNotFoundResponse({ description: 'Request not found, or not yours' })
  list(
    @CurrentSession() auth: AuthenticatedSession,
    @Param('requestId', { schema: z.uuid() }) requestId: string,
  ): Promise<RequestMissionsResponseDto> {
    return this.missionService.listForRequest(auth, requestId);
  }
}
