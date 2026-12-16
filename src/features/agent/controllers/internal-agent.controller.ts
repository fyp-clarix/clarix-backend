import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Param,
  Post,
  StreamableFile,
} from '@nestjs/common';
import { z } from 'zod';
import { MissionService } from '../../mission/mission.service.js';
import { ApiCreatedResponse, ApiExcludeController } from '@nestjs/swagger';
import { AgentServiceOnly } from '../../auth/decorators/agent-access.decorator.js';
import { AgentService } from '../agent.service.js';
import {
  type CreateBriefingDto,
  createBriefingSchema,
  type CreateReminderDto,
  createReminderSchema,
  type CreateAutomatedRecommendationDto,
  createAutomatedRecommendationSchema,
  type CreateUrgencyDto,
  createUrgencySchema,
  type RecommendationDto,
  recommendationSchema,
  urgencyResponseSchema,
} from '../dto/agent.dto.js';

// Where the background agents write their outputs ("Authorization: Service <AGENT_SERVICE_TOKEN>", 2026-12-01).
// Left out of the public OpenAPI document: the frontend never calls these.
@Controller('internal/agent')
@AgentServiceOnly()
@ApiExcludeController()
export class InternalAgentController {
  constructor(
    private readonly agentService: AgentService,
    private readonly missionService: MissionService,
  ) {}

  // A completed mission's proof photo, for the delivery evidence review to look at (2026-12-14). Never cached.
  @Get('missions/:missionId/proofs/:proofId')
  @Header('Cache-Control', 'private, no-store')
  async proof(
    @Param('missionId', { schema: z.uuid() }) missionId: string,
    @Param('proofId', { schema: z.uuid() }) proofId: string,
  ): Promise<StreamableFile> {
    const object = await this.missionService.openProofForReview(
      missionId,
      proofId,
    );
    return new StreamableFile(object.body, {
      type: object.contentType,
      length: object.byteSize ?? undefined,
    });
  }

  @Post('urgency')
  @ApiCreatedResponse({ standardSchema: urgencyResponseSchema })
  recordUrgency(
    @Body({ schema: createUrgencySchema }) dto: CreateUrgencyDto,
  ): Promise<{ id: string }> {
    return this.agentService.recordUrgency(dto);
  }

  // A stalled-mission reminder: a notification only, at most daily per mission and stage.
  @Post('reminders')
  @HttpCode(204)
  remind(
    @Body({ schema: createReminderSchema }) dto: CreateReminderDto,
  ): Promise<void> {
    return this.agentService.remind(dto);
  }

  @Post('briefings')
  @ApiCreatedResponse({ standardSchema: urgencyResponseSchema })
  recordBriefing(
    @Body({ schema: createBriefingSchema }) dto: CreateBriefingDto,
  ): Promise<{ id: string }> {
    return this.agentService.recordBriefing(dto);
  }

  @Post('recommendations')
  @ApiCreatedResponse({ standardSchema: recommendationSchema })
  createRecommendation(
    @Body({ schema: createAutomatedRecommendationSchema })
    dto: CreateAutomatedRecommendationDto,
  ): Promise<RecommendationDto> {
    return this.agentService.createAutomated(dto);
  }

  // The stale check over pending suggestions, asked for (debounced) after any change the agents service hears.
  @Post('recommendations/sweep')
  @HttpCode(204)
  sweepRecommendations(): Promise<void> {
    return this.agentService.sweepAll();
  }
}
