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
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiServiceUnavailableResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { z } from 'zod';
import {
  CopilotWritable,
  UserOnly,
} from '../../auth/decorators/agent-access.decorator.js';
import { CurrentDelegation } from '../../auth/decorators/current-delegation.decorator.js';
import { CurrentSession } from '../../auth/decorators/current-session.decorator.js';
import type {
  AuthenticatedSession,
  RequestDelegation,
} from '../../auth/session/session.types.js';
import { AgentService } from '../agent.service.js';
import {
  type CreateRecommendationDto,
  createRecommendationSchema,
  type DecideRecommendationDto,
  decideRecommendationSchema,
  type ListRecommendationsQueryDto,
  listRecommendationsQuerySchema,
  type ListRecommendationsResponseDto,
  listRecommendationsResponseSchema,
  type RecommendationDto,
  recommendationSchema,
  type RefreshRecommendationsDto,
  refreshRecommendationsSchema,
} from '../dto/agent.dto.js';

// Agent suggestions for the people who decide them (FR-14, FR-15; 2026-12-01): an organization's role holders see
// their organization's, the system admin those with no organization. Approve executes through the normal
// services (owners still accept stock); reject executes nothing. The copilot may approve too, but only after the
// user confirmed that exact call on a card.
@Controller('recommendations')
@ApiUnauthorizedResponse({ description: 'No valid session' })
export class RecommendationController {
  constructor(private readonly agentService: AgentService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({
    standardSchema: listRecommendationsResponseSchema,
    description: 'Newest first',
  })
  @ApiForbiddenResponse({
    description: 'Not an organization member or the system admin',
  })
  list(
    @CurrentSession() auth: AuthenticatedSession,
    @Query({ schema: listRecommendationsQuerySchema })
    query: ListRecommendationsQueryDto,
  ): Promise<ListRecommendationsResponseDto> {
    return this.agentService.list(auth, query);
  }

  // The reviewer asks for matches computed now; nothing is announced, and the list afterwards holds the result.
  @Post('refresh')
  @UserOnly()
  @HttpCode(204)
  @ApiNoContentResponse({
    description: 'Matches recomputed and out-of-date suggestions marked STALE',
  })
  @ApiForbiddenResponse({
    description: 'Not an organization member or the system admin',
  })
  @ApiServiceUnavailableResponse({
    description: 'The agents service is not configured or not reachable',
  })
  refresh(
    @CurrentSession() auth: AuthenticatedSession,
    @Body({ schema: refreshRecommendationsSchema })
    dto: RefreshRecommendationsDto,
  ): Promise<void> {
    return this.agentService.refresh(auth, dto);
  }

  @Get(':recommendationId')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: recommendationSchema })
  @ApiNotFoundResponse({ description: 'Not one the caller may review' })
  get(
    @CurrentSession() auth: AuthenticatedSession,
    @Param('recommendationId', { schema: z.uuid() }) id: string,
  ): Promise<RecommendationDto> {
    return this.agentService.get(auth, id);
  }

  // The copilot records a suggestion the user asked for in chat; it is shown there as an approval card.
  @Post()
  @CopilotWritable()
  @ApiCreatedResponse({ standardSchema: recommendationSchema })
  @ApiForbiddenResponse({
    description:
      'Not called by the copilot, or the user could not review this suggestion',
  })
  createFromChat(
    @CurrentSession() auth: AuthenticatedSession,
    @CurrentDelegation() delegation: RequestDelegation,
    @Body({ schema: createRecommendationSchema }) dto: CreateRecommendationDto,
  ): Promise<RecommendationDto> {
    return this.agentService.createFromChat(auth, delegation, dto);
  }

  @Post(':recommendationId/approve')
  @HttpCode(200)
  @ApiOkResponse({ standardSchema: recommendationSchema })
  @ApiForbiddenResponse({
    description:
      "The caller's role cannot decide this type, or a bad Origin/CSRF token",
  })
  @ApiNotFoundResponse({ description: 'Not one the caller may review' })
  @ApiConflictResponse({
    description:
      'Already decided, or out of date (marked STALE, nothing executed)',
  })
  approve(
    @CurrentSession() auth: AuthenticatedSession,
    @Param('recommendationId', { schema: z.uuid() }) id: string,
    @Body({ schema: decideRecommendationSchema }) dto: DecideRecommendationDto,
  ): Promise<RecommendationDto> {
    return this.agentService.approve(auth, id, dto);
  }

  @Post(':recommendationId/reject')
  @HttpCode(200)
  @ApiOkResponse({ standardSchema: recommendationSchema })
  @ApiForbiddenResponse({
    description:
      "The caller's role cannot decide this type, or a bad Origin/CSRF token",
  })
  @ApiNotFoundResponse({ description: 'Not one the caller may review' })
  @ApiConflictResponse({ description: 'Already decided' })
  reject(
    @CurrentSession() auth: AuthenticatedSession,
    @Param('recommendationId', { schema: z.uuid() }) id: string,
    @Body({ schema: decideRecommendationSchema }) dto: DecideRecommendationDto,
  ): Promise<RecommendationDto> {
    return this.agentService.reject(auth, id, dto);
  }
}
