import { Module } from "@nestjs/common";
import { SessionService } from "./session.service.js";
import { SessionRepository } from "./session.repository.js";
import { DelegationService } from "../delegation/delegation.service.js";
import { CopilotActionGate } from "../delegation/copilot-action-gate.js";

@Module({
  providers: [SessionService, SessionRepository, DelegationService, CopilotActionGate],
  exports: [SessionService, DelegationService, CopilotActionGate],
})
export class SessionModule {}
