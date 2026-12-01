-- Phase 4 of the multi-agent system (2026-12-01): review flags (duplicates, suspicious appeals), a subject key so a
-- newer suggestion replaces the pending one about the same thing, and event briefings (FR-13).
-- CreateEnum
CREATE TYPE "BriefingAuthor" AS ENUM ('MODEL', 'TEMPLATE');

-- AlterEnum
ALTER TYPE "RecommendationType" ADD VALUE 'REVIEW_FLAG';

-- AlterTable
ALTER TABLE "AgentRecommendation" ADD COLUMN     "subjectKey" VARCHAR(200);

-- CreateTable
CREATE TABLE "AgentBriefing" (
    "id" UUID NOT NULL,
    "eventId" UUID NOT NULL,
    "ruleVersion" VARCHAR(50) NOT NULL,
    "facts" JSONB NOT NULL,
    "factsHash" VARCHAR(64) NOT NULL,
    "summary" TEXT NOT NULL,
    "writtenBy" "BriefingAuthor" NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AgentBriefing_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AgentBriefing_eventId_createdAt_idx" ON "AgentBriefing"("eventId", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "AgentRecommendation_subjectKey_status_idx" ON "AgentRecommendation"("subjectKey", "status");

-- AddForeignKey
ALTER TABLE "AgentBriefing" ADD CONSTRAINT "AgentBriefing_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "Event"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- The agents see each suggestion's subject key (to skip one already raised or decided with the same inputs), and
-- when each event was last briefed and from which facts (to write only when they changed).
CREATE OR REPLACE VIEW agent.recommendation AS
  SELECT "id", "eventId", "itemId", "type", "status", "source", "reviewerOrganizationId", "ruleVersion", "proposedAction", "inputHash", "createdAt", "subjectKey" FROM "AgentRecommendation";

CREATE VIEW agent.briefing AS
  SELECT "id", "eventId", "factsHash", "createdAt" FROM "AgentBriefing";
GRANT SELECT ON agent.briefing TO clarix_agent_reader;
