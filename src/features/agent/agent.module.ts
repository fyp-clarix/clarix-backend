import { Module } from '@nestjs/common';
import { MissionModule } from '../mission/mission.module.js';
import { AgentRepository } from './agent.repository.js';
import { AgentService } from './agent.service.js';
import { InternalAgentController } from './controllers/internal-agent.controller.js';
import { RecommendationController } from './controllers/recommendation.controller.js';

// Agent outputs (urgency, recommendations) and the human decisions on them (2026-12-01).
@Module({
  imports: [MissionModule],
  controllers: [InternalAgentController, RecommendationController],
  providers: [AgentService, AgentRepository],
  exports: [AgentService],
})
export class AgentModule {}
