import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Param,
  Post,
} from '@nestjs/common';
import {
  ApiConflictResponse,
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
import { AgentService } from '../agent.service.js';
import {
  type BriefingDto,
  briefingSchema,
  type OverrideUrgencyDto,
  overrideUrgencySchema,
  type UrgencyListDto,
  urgencyListSchema,
} from '../dto/agent.dto.js';

// Urgency scores from the triage agent (FR-04, FR-15) and event briefings (FR-13), 2026-12-01: the newest assessment of each request, with its
// breakdown and explanation, most urgent first. Non-binding: they order work, they change nothing.
@Controller()
@ApiUnauthorizedResponse({ description: 'No valid session' })
export class UrgencyController {
  constructor(private readonly agentService: AgentService) {}

  @Get('events/:eventId/urgency')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: urgencyListSchema })
  @ApiNotFoundResponse({
    description: 'Not an event your organization takes part in',
  })
  eventUrgency(
    @CurrentSession() auth: AuthenticatedSession,
    @Param('eventId', { schema: z.uuid() }) eventId: string,
  ): Promise<UrgencyListDto> {
    return this.agentService.eventUrgency(auth, eventId);
  }

  // A person's score in place of the agent's; it carries over when the agent re-scores the request.
  @Post('requests/:requestId/urgency/override')
  @HttpCode(204)
  @ApiNoContentResponse({ description: 'Override set' })
  @ApiForbiddenResponse({
    description:
      "Not the event lead's lead coordinator (or, for an appeal, the system admin), or a bad Origin/CSRF token",
  })
  @ApiNotFoundResponse({ description: 'Request not found' })
  @ApiConflictResponse({ description: 'No urgency score yet' })
  overrideUrgency(
    @CurrentSession() auth: AuthenticatedSession,
    @Param('requestId', { schema: z.uuid() }) requestId: string,
    @Body({ schema: overrideUrgencySchema }) dto: OverrideUrgencyDto,
  ): Promise<void> {
    return this.agentService.overrideUrgency(auth, requestId, dto);
  }

  @Delete('requests/:requestId/urgency/override')
  @HttpCode(204)
  @ApiNoContentResponse({
    description: "Override cleared: the agent's score applies again",
  })
  @ApiForbiddenResponse({
    description:
      "Not the event lead's lead coordinator (or, for an appeal, the system admin), or a bad Origin/CSRF token",
  })
  @ApiNotFoundResponse({ description: 'Request not found' })
  @ApiConflictResponse({ description: 'No urgency score yet' })
  clearUrgencyOverride(
    @CurrentSession() auth: AuthenticatedSession,
    @Param('requestId', { schema: z.uuid() }) requestId: string,
  ): Promise<void> {
    return this.agentService.overrideUrgency(auth, requestId, null);
  }

  // FR-13: the event's situation in a few sentences, with the facts it was written from.
  @Get('events/:eventId/briefing')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: briefingSchema })
  @ApiNotFoundResponse({
    description:
      'Not an event your organization takes part in, or no briefing yet',
  })
  eventBriefing(
    @CurrentSession() auth: AuthenticatedSession,
    @Param('eventId', { schema: z.uuid() }) eventId: string,
  ): Promise<BriefingDto> {
    return this.agentService.eventBriefing(auth, eventId);
  }

  @Get('admin/appeals/urgency')
  @Roles('SYSTEM_ADMIN')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: urgencyListSchema })
  @ApiForbiddenResponse({ description: 'Not the system admin' })
  appealUrgency(): Promise<UrgencyListDto> {
    return this.agentService.appealUrgency();
  }
}
