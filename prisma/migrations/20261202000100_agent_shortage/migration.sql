-- Phase 3 of the multi-agent system (2026-12-01): shortage alerts, and the urgency input snapshot for the agents.
ALTER TYPE "RecommendationType" ADD VALUE 'SHORTAGE_ALERT';

-- The triage agent compares its new inputs with the last ones it wrote (inputHash inside the snapshot), so the view
-- now includes the snapshot. It holds only what the agent computed from other agent views: no personal data.
CREATE OR REPLACE VIEW agent.urgency AS
  SELECT "id", "requestId", "ruleVersion", "score", "scoreBreakdown", "explanation", "assessedAt", "overrideScore", "overrideReason", "overriddenAt", "safeInputSnapshot" FROM "UrgencyAssessment";
