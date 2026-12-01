import { Module } from '@nestjs/common';
import { SessionModule } from '../auth/session/session.module.js';
import { CopilotController } from './controllers/copilot.controller.js';
import { CopilotRepository } from './copilot.repository.js';
import { CopilotService } from './copilot.service.js';

// The signed-in user's copilot: threads, turns relayed to the agents service, and confirm cards (2026-12-01).
@Module({
  imports: [SessionModule],
  controllers: [CopilotController],
  providers: [CopilotService, CopilotRepository],
})
export class CopilotModule {}
