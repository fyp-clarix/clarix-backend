import { Module } from '@nestjs/common';
import { SessionModule } from '../auth/session/session.module.js';
import { DomainEventModule } from '../domain-event/domain-event.module.js';
import { MissionModule } from '../mission/mission.module.js';
import { AgentActionRepository } from './agent-action.repository.js';
import { AgentActionService } from './agent-action.service.js';
import { AgentRepository } from './agent.repository.js';
import { AgentService } from './agent.service.js';
import { AgentsClientModule } from './client/agents-client.module.js';
import { AgentActionController } from './controllers/agent-action.controller.js';
import { InternalAgentController } from './controllers/internal-agent.controller.js';
import { RecommendationController } from './controllers/recommendation.controller.js';
import { UrgencyController } from './controllers/urgency.controller.js';

// Agent outputs (urgency, recommendations) and the human decisions on them (2026-12-01); the history of what the
// agent did after an approval (2026-12-16).
@Module({
  imports: [
    MissionModule,
    DomainEventModule,
    SessionModule,
    AgentsClientModule,
  ],
  controllers: [
    InternalAgentController,
    RecommendationController,
    UrgencyController,
    AgentActionController,
  ],
  providers: [
    AgentService,
    AgentRepository,
    AgentActionService,
    AgentActionRepository,
  ],
  exports: [AgentService],
})
export class AgentModule {}
