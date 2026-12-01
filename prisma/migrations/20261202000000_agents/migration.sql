-- Multi-agent foundation (2026-12-01): copilot threads, messages and pending actions; recommendation source,
-- reviewer and input hash; and the read-only "agent" schema the agents service reads.
-- CreateEnum
CREATE TYPE "RecommendationSource" AS ENUM ('AUTOMATED', 'CHAT');

-- CreateEnum
CREATE TYPE "CopilotMessageRole" AS ENUM ('USER', 'ASSISTANT');

-- CreateEnum
CREATE TYPE "PendingActionStatus" AS ENUM ('PENDING', 'CONFIRMED', 'CANCELLED', 'EXECUTED', 'FAILED', 'EXPIRED');

-- AlterTable
ALTER TABLE "AgentRecommendation" ADD COLUMN     "inputHash" VARCHAR(64),
ADD COLUMN     "requestedById" UUID,
ADD COLUMN     "reviewerOrganizationId" UUID,
ADD COLUMN     "source" "RecommendationSource" NOT NULL DEFAULT 'AUTOMATED',
ADD COLUMN     "staleReason" VARCHAR(500),
ADD COLUMN     "threadId" UUID;

-- CreateTable
CREATE TABLE "CopilotThread" (
    "id" UUID NOT NULL,
    "accountId" UUID NOT NULL,
    "title" VARCHAR(200) NOT NULL DEFAULT 'New conversation',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "CopilotThread_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CopilotMessage" (
    "id" UUID NOT NULL,
    "threadId" UUID NOT NULL,
    "role" "CopilotMessageRole" NOT NULL,
    "content" TEXT NOT NULL,
    "parts" JSONB,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CopilotMessage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PendingAction" (
    "id" UUID NOT NULL,
    "threadId" UUID NOT NULL,
    "accountId" UUID NOT NULL,
    "tool" VARCHAR(100) NOT NULL,
    "method" VARCHAR(10) NOT NULL,
    "path" VARCHAR(500) NOT NULL,
    "body" JSONB,
    "bodyHash" VARCHAR(64),
    "summary" JSONB NOT NULL,
    "status" "PendingActionStatus" NOT NULL DEFAULT 'PENDING',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decidedAt" TIMESTAMPTZ(3),
    "consumedAt" TIMESTAMPTZ(3),
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "PendingAction_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CopilotThread_accountId_updatedAt_idx" ON "CopilotThread"("accountId", "updatedAt" DESC);

-- CreateIndex
CREATE INDEX "CopilotMessage_threadId_createdAt_idx" ON "CopilotMessage"("threadId", "createdAt");

-- CreateIndex
CREATE INDEX "PendingAction_threadId_createdAt_idx" ON "PendingAction"("threadId", "createdAt");

-- CreateIndex
CREATE INDEX "AgentRecommendation_reviewerOrganizationId_status_idx" ON "AgentRecommendation"("reviewerOrganizationId", "status");

-- AddForeignKey
ALTER TABLE "AgentRecommendation" ADD CONSTRAINT "AgentRecommendation_requestedById_fkey" FOREIGN KEY ("requestedById") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AgentRecommendation" ADD CONSTRAINT "AgentRecommendation_threadId_fkey" FOREIGN KEY ("threadId") REFERENCES "CopilotThread"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AgentRecommendation" ADD CONSTRAINT "AgentRecommendation_reviewerOrganizationId_fkey" FOREIGN KEY ("reviewerOrganizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CopilotThread" ADD CONSTRAINT "CopilotThread_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CopilotMessage" ADD CONSTRAINT "CopilotMessage_threadId_fkey" FOREIGN KEY ("threadId") REFERENCES "CopilotThread"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PendingAction" ADD CONSTRAINT "PendingAction_threadId_fkey" FOREIGN KEY ("threadId") REFERENCES "CopilotThread"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ─── Read-only views for the agents service ───
-- The agents service reads these views only, through a role granted nothing else. They leave out every secret
-- and contact detail: no emails, phones, password hashes, wallet keys or addresses, evidence references, and
-- people appear as id and display name only. Donations are summed per item, so no donor is named.
-- Views run with their owner's rights, so the reader role needs no grant on the underlying tables.
CREATE SCHEMA IF NOT EXISTS agent;

CREATE VIEW agent.person AS
  SELECT "id", "displayName", "platformRole", "status", "createdAt" FROM "Account";

CREATE VIEW agent.organization AS
  SELECT "id", "name", "type", "verificationStatus", "reviewedAt", "createdAt" FROM "Organization";

CREATE VIEW agent.membership AS
  SELECT "id", "organizationId", "accountId", "role", "status", "volunteerEnabled", "joinedAt", "endedAt" FROM "OrganizationMembership";

CREATE VIEW agent.location AS
  SELECT "id", "name", "area", "latitude", "longitude" FROM "Location";

CREATE VIEW agent.category AS
  SELECT "id", "code", "name", "supportedType", "allowedUnits", "active" FROM "ResourceCategory";

CREATE VIEW agent.event AS
  SELECT "id", "title", "description", "status", "featuredAt", "createdAt", "updatedAt" FROM "Event";

CREATE VIEW agent.participation AS
  SELECT "id", "eventId", "organizationId", "role", "status", "invitedAt", "acceptedAt", "endedAt" FROM "EventParticipation";

CREATE VIEW agent.inventory AS
  SELECT "id", "organizationId", "categoryId", "locationId", "name", "unit", "availableQuantity", "lowStockThreshold", "updatedAt" FROM "OrganizationInventory";

CREATE VIEW agent.stock AS
  SELECT c."id", p."eventId", p."organizationId", c."participationId", c."inventoryId", i."categoryId", i."locationId", i."name", i."unit",
         c."contributedQuantity", c."remainingQuantity", c."status", c."createdAt"
  FROM "EventStockContribution" c
  JOIN "EventParticipation" p ON p."id" = c."participationId"
  JOIN "OrganizationInventory" i ON i."id" = c."inventoryId";

CREATE VIEW agent.request AS
  SELECT "id", "eventId", "submittedById", "requestingOrganizationId", "locationId", "title", "description", "status", "createdAt", "updatedAt" FROM "AidRequest";

CREATE VIEW agent.item AS
  SELECT "id", "requestId", "categoryId", "type", "description", "targetQuantity", "unit", "status", "createdAt", "updatedAt" FROM "RequestItem";

CREATE VIEW agent.commitment AS
  SELECT "id", "itemId", "contributorOrganizationId", "acceptedQuantity", "cancelledQuantity", "status", "createdAt", "completedAt" FROM "Commitment";

CREATE VIEW agent.assignment AS
  SELECT "id", "stockContributionId", "itemId", "commitmentId", "quantity", "status", "createdAt", "ownerDecidedAt" FROM "EventAssignment";

CREATE VIEW agent.mission AS
  SELECT m."id", m."commitmentId", m."status", m."createdAt", m."updatedAt", c."itemId", c."contributorOrganizationId", c."acceptedQuantity"
  FROM "Mission" m JOIN "Commitment" c ON c."id" = m."commitmentId";

CREATE VIEW agent.volunteer_offer AS
  SELECT "id", "missionId", "membershipId", "status", "offeredAt", "acceptedAt", "endedAt" FROM "VolunteerAssignment";

CREATE VIEW agent.completion AS
  SELECT "id", "commitmentId", "claimedQuantity", "submittedAt" FROM "CompletionDeclaration";

CREATE VIEW agent.item_funding AS
  SELECT "itemId", count(*)::int AS "donationCount", COALESCE(sum("tokenAmount"), 0) AS "confirmedAmount"
  FROM "Donation" WHERE "status" = 'CONFIRMED' GROUP BY "itemId";

CREATE VIEW agent.urgency AS
  SELECT "id", "requestId", "ruleVersion", "score", "scoreBreakdown", "explanation", "assessedAt", "overrideScore", "overrideReason", "overriddenAt" FROM "UrgencyAssessment";

CREATE VIEW agent.recommendation AS
  SELECT "id", "eventId", "itemId", "type", "status", "source", "reviewerOrganizationId", "ruleVersion", "proposedAction", "inputHash", "createdAt" FROM "AgentRecommendation";

-- The reader role: SELECT on the agent schema only. A login user for the agents service is created per
-- environment outside migrations (its password is a secret), e.g.
--   CREATE ROLE clarix_agent LOGIN PASSWORD '<secret>' IN ROLE clarix_agent_reader;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'clarix_agent_reader') THEN
    CREATE ROLE clarix_agent_reader NOLOGIN;
  END IF;
END $$;
GRANT USAGE ON SCHEMA agent TO clarix_agent_reader;
GRANT SELECT ON ALL TABLES IN SCHEMA agent TO clarix_agent_reader;
ALTER DEFAULT PRIVILEGES IN SCHEMA agent GRANT SELECT ON TABLES TO clarix_agent_reader;
