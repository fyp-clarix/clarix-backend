import { Controller, Get, Header, Query } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { CurrentSession } from '../../auth/decorators/current-session.decorator.js';
import type { AuthenticatedSession } from '../../auth/session/session.types.js';
import { AgentActionService } from '../agent-action.service.js';
import {
  type ListAgentActionsQueryDto,
  listAgentActionsQuerySchema,
  type ListAgentActionsResponseDto,
  listAgentActionsResponseSchema,
} from '../dto/agent-action.dto.js';

// What the agent did after a person approved it (2026-12-16): approved nudges and chat cards, and approved
// suggestions that executed, for the caller's organization (its coordinators, lead coordinators and admins) or,
// for the system admin, what system admins approved. Read-only; the cards' request bodies are never returned.
@Controller('agent/actions')
@ApiUnauthorizedResponse({ description: 'No valid session' })
export class AgentActionController {
  constructor(private readonly actions: AgentActionService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({
    standardSchema: listAgentActionsResponseSchema,
    description:
      'Newest approval first, with every event that has history for the filter to offer',
  })
  @ApiBadRequestResponse({ description: 'Both eventId and general asked for' })
  @ApiForbiddenResponse({
    description:
      'Not a coordinator, lead coordinator or admin of an organization, nor the system admin',
  })
  list(
    @CurrentSession() auth: AuthenticatedSession,
    @Query({ schema: listAgentActionsQuerySchema })
    query: ListAgentActionsQueryDto,
  ): Promise<ListAgentActionsResponseDto> {
    return this.actions.list(auth, query);
  }
}
