import { Module } from '@nestjs/common';
import { AgentsClientModule } from '../agent/client/agents-client.module.js';
import { SessionModule } from '../auth/session/session.module.js';
import { CopilotController } from './controllers/copilot.controller.js';
import { CopilotRepository } from './copilot.repository.js';
import { CopilotService } from './copilot.service.js';
import { NudgeStore } from './nudge.store.js';

// The signed-in user's copilot: threads, turns relayed to the agents service, and confirm cards (2026-12-01);
// proactive nudges, offered from Redis and run only once the user accepts (2026-12-16).
@Module({
  imports: [SessionModule, AgentsClientModule],
  controllers: [CopilotController],
  providers: [CopilotService, CopilotRepository, NudgeStore],
})
export class CopilotModule {}
