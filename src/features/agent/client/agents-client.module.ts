import { Module } from '@nestjs/common';
import { AgentsClient } from './agents.client.js';

// The backend's calls to the agents service, shared by the copilot and the suggestions page (2026-12-16).
@Module({
  providers: [AgentsClient],
  exports: [AgentsClient],
})
export class AgentsClientModule {}
