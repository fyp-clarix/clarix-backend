import { Body, Controller, Post } from '@nestjs/common';
import { ApiCreatedResponse, ApiExcludeController } from '@nestjs/swagger';
import { AgentServiceOnly } from '../../auth/decorators/agent-access.decorator.js';
import { AgentService } from '../agent.service.js';
import {
  type CreateRecommendationDto,
  createRecommendationSchema,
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
  constructor(private readonly agentService: AgentService) {}

  @Post('urgency')
  @ApiCreatedResponse({ standardSchema: urgencyResponseSchema })
  recordUrgency(@Body({ schema: createUrgencySchema }) dto: CreateUrgencyDto): Promise<{ id: string }> {
    return this.agentService.recordUrgency(dto);
  }

  @Post('recommendations')
  @ApiCreatedResponse({ standardSchema: recommendationSchema })
  createRecommendation(@Body({ schema: createRecommendationSchema }) dto: CreateRecommendationDto): Promise<RecommendationDto> {
    return this.agentService.createAutomated(dto);
  }
}
