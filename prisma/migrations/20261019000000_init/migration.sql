-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "PlatformRole" AS ENUM ('MEMBER', 'SYSTEM_ADMIN');

-- CreateEnum
CREATE TYPE "AccountStatus" AS ENUM ('ACTIVE', 'SUSPENDED', 'CLOSED');

-- CreateEnum
CREATE TYPE "ChainNetwork" AS ENUM ('SEPOLIA');

-- CreateEnum
CREATE TYPE "OrganizationType" AS ENUM ('NGO', 'GOVERNMENT_AGENCY');

-- CreateEnum
CREATE TYPE "VerificationStatus" AS ENUM ('PENDING', 'VERIFIED', 'REJECTED', 'SUSPENDED');

-- CreateEnum
CREATE TYPE "MembershipRole" AS ENUM ('ORG_ADMIN', 'LEAD_COORDINATOR', 'COORDINATOR', 'STAFF');

-- CreateEnum
CREATE TYPE "MembershipStatus" AS ENUM ('ACTIVE', 'INACTIVE');

-- CreateEnum
CREATE TYPE "ItemType" AS ENUM ('GOODS', 'SERVICE', 'FUNDS');

-- CreateEnum
CREATE TYPE "AidRequestStatus" AS ENUM ('OPEN', 'TARGET_MET');

-- CreateEnum
CREATE TYPE "RequestItemStatus" AS ENUM ('OPEN', 'TARGET_MET', 'CLOSED');

-- CreateEnum
CREATE TYPE "CommitmentStatus" AS ENUM ('ACTIVE', 'COMPLETED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "MissionStatus" AS ENUM ('CREATED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "EventStatus" AS ENUM ('AWAITING_LEAD', 'ACTIVE', 'PAUSED_AWAITING_LEAD', 'RECOVERY', 'CLOSED');

-- CreateEnum
CREATE TYPE "ParticipationRole" AS ENUM ('LEAD', 'PARTICIPANT');

-- CreateEnum
CREATE TYPE "ParticipationStatus" AS ENUM ('PENDING', 'ACTIVE', 'DECLINED', 'WITHDRAWN');

-- CreateEnum
CREATE TYPE "StockContributionStatus" AS ENUM ('ACTIVE', 'WITHDRAWN');

-- CreateEnum
CREATE TYPE "EventAssignmentStatus" AS ENUM ('PROPOSED', 'OWNER_ACCEPTED', 'OWNER_REJECTED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "VolunteerAssignmentStatus" AS ENUM ('OFFERED', 'ACCEPTED', 'DECLINED', 'RELEASED');

-- CreateEnum
CREATE TYPE "RecommendationType" AS ENUM ('PRIORITY', 'RESOURCE_MATCH', 'VOLUNTEER_MATCH', 'MISSION_PROPOSAL', 'DUPLICATION_ALERT');

-- CreateEnum
CREATE TYPE "RecommendationStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'STALE');

-- CreateEnum
CREATE TYPE "DecisionOutcome" AS ENUM ('APPROVED', 'REJECTED');

-- CreateEnum
CREATE TYPE "ExecutionStatus" AS ENUM ('PENDING', 'SUCCEEDED', 'FAILED', 'STALE');

-- CreateEnum
CREATE TYPE "ProviderOrderPurpose" AS ENUM ('ON_RAMP', 'OFF_RAMP');

-- CreateEnum
CREATE TYPE "ProviderMode" AS ENUM ('SANDBOX', 'SIMULATED_FALLBACK');

-- CreateEnum
CREATE TYPE "ProviderOrderStatus" AS ENUM ('PENDING', 'CONFIRMED', 'FAILED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "SettlementStatus" AS ENUM ('PENDING', 'CONFIRMED', 'FAILED');

-- CreateEnum
CREATE TYPE "OutboxEventType" AS ENUM ('NOTIFICATION', 'AUDIT_SUBMISSION', 'AGENT_JOB');

-- CreateEnum
CREATE TYPE "AuditEventType" AS ENUM ('DONATION_RECORDED', 'ALLOCATION_APPROVED', 'DISTRIBUTION_DISPATCHED', 'CONTRIBUTOR_COMPLETION_RECORDED', 'MISSION_COMPLETED');

-- CreateEnum
CREATE TYPE "NotificationType" AS ENUM ('REQUEST_STATUS', 'ITEM_EDIT', 'MISSION_PROGRESS', 'EVENT_INVITATION', 'EVENT_LEAD', 'ORGANIZATION_REVIEW', 'VOLUNTEER_ASSIGNMENT');

-- CreateEnum
CREATE TYPE "DeliveryStatus" AS ENUM ('PENDING', 'SUCCEEDED', 'FAILED');

-- CreateTable
CREATE TABLE "Account" (
    "id" UUID NOT NULL,
    "email" VARCHAR(254) NOT NULL,
    "passwordHash" VARCHAR(255) NOT NULL,
    "platformRole" "PlatformRole" NOT NULL DEFAULT 'MEMBER',
    "status" "AccountStatus" NOT NULL DEFAULT 'ACTIVE',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Account_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AuthSession" (
    "id" UUID NOT NULL,
    "accountId" UUID NOT NULL,
    "tokenHash" BYTEA NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastUsedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "idleExpiresAt" TIMESTAMPTZ(3) NOT NULL,
    "absoluteExpiresAt" TIMESTAMPTZ(3) NOT NULL,
    "revokedAt" TIMESTAMPTZ(3),

    CONSTRAINT "AuthSession_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Wallet" (
    "id" UUID NOT NULL,
    "accountId" UUID,
    "organizationId" UUID,
    "controllerAccountId" UUID,
    "address" VARCHAR(42) NOT NULL,
    "network" "ChainNetwork" NOT NULL DEFAULT 'SEPOLIA',
    "encryptedPrivateKey" BYTEA NOT NULL,
    "keyVersion" INTEGER NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Wallet_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Organization" (
    "id" UUID NOT NULL,
    "applicantId" UUID NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "type" "OrganizationType" NOT NULL,
    "verificationStatus" "VerificationStatus" NOT NULL DEFAULT 'PENDING',
    "verificationEvidenceRef" VARCHAR(500),
    "reviewReason" TEXT,
    "reviewedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Organization_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OrganizationMembership" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "accountId" UUID NOT NULL,
    "role" "MembershipRole" NOT NULL,
    "status" "MembershipStatus" NOT NULL DEFAULT 'ACTIVE',
    "volunteerEnabled" BOOLEAN NOT NULL DEFAULT false,
    "joinedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "endedAt" TIMESTAMPTZ(3),

    CONSTRAINT "OrganizationMembership_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Location" (
    "id" UUID NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "publicAddress" VARCHAR(500) NOT NULL,
    "latitude" DECIMAL(9,6) NOT NULL,
    "longitude" DECIMAL(9,6) NOT NULL,
    "sourceRef" VARCHAR(500),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Location_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ResourceCategory" (
    "id" UUID NOT NULL,
    "code" VARCHAR(50) NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "supportedType" "ItemType" NOT NULL,
    "allowedUnits" TEXT[],
    "active" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "ResourceCategory_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Event" (
    "id" UUID NOT NULL,
    "createdById" UUID NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "description" TEXT,
    "status" "EventStatus" NOT NULL DEFAULT 'AWAITING_LEAD',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Event_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EventParticipation" (
    "id" UUID NOT NULL,
    "eventId" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "invitedById" UUID NOT NULL,
    "acceptedById" UUID,
    "acceptedLeadId" UUID,
    "role" "ParticipationRole" NOT NULL,
    "status" "ParticipationStatus" NOT NULL DEFAULT 'PENDING',
    "invitedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "acceptedAt" TIMESTAMPTZ(3),
    "endedAt" TIMESTAMPTZ(3),

    CONSTRAINT "EventParticipation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OrganizationInventory" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "categoryId" UUID NOT NULL,
    "locationId" UUID NOT NULL,
    "unit" VARCHAR(30) NOT NULL,
    "availableQuantity" DECIMAL(14,3) NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "OrganizationInventory_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EventStockContribution" (
    "id" UUID NOT NULL,
    "participationId" UUID NOT NULL,
    "inventoryId" UUID NOT NULL,
    "contributedQuantity" DECIMAL(14,3) NOT NULL,
    "remainingQuantity" DECIMAL(14,3) NOT NULL,
    "status" "StockContributionStatus" NOT NULL DEFAULT 'ACTIVE',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EventStockContribution_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AidRequest" (
    "id" UUID NOT NULL,
    "submittedById" UUID NOT NULL,
    "eventId" UUID NOT NULL,
    "requestingOrganizationId" UUID,
    "locationId" UUID NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "description" TEXT NOT NULL,
    "status" "AidRequestStatus" NOT NULL DEFAULT 'OPEN',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "AidRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RequestItem" (
    "id" UUID NOT NULL,
    "requestId" UUID NOT NULL,
    "categoryId" UUID NOT NULL,
    "fundsRecipientWalletId" UUID,
    "type" "ItemType" NOT NULL,
    "description" TEXT NOT NULL,
    "targetQuantity" DECIMAL(38,18) NOT NULL,
    "unit" VARCHAR(30) NOT NULL,
    "status" "RequestItemStatus" NOT NULL DEFAULT 'OPEN',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "RequestItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Commitment" (
    "id" UUID NOT NULL,
    "itemId" UUID NOT NULL,
    "contributorOrganizationId" UUID NOT NULL,
    "acceptedQuantity" DECIMAL(14,3) NOT NULL,
    "cancelledQuantity" DECIMAL(14,3) NOT NULL DEFAULT 0,
    "cancelledById" UUID,
    "cancelledAt" TIMESTAMPTZ(3),
    "cancellationReason" TEXT,
    "status" "CommitmentStatus" NOT NULL DEFAULT 'ACTIVE',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMPTZ(3),

    CONSTRAINT "Commitment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Mission" (
    "id" UUID NOT NULL,
    "commitmentId" UUID NOT NULL,
    "status" "MissionStatus" NOT NULL DEFAULT 'CREATED',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Mission_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CompletionDeclaration" (
    "id" UUID NOT NULL,
    "commitmentId" UUID NOT NULL,
    "submittedById" UUID NOT NULL,
    "claimedQuantity" DECIMAL(14,3) NOT NULL,
    "submittedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CompletionDeclaration_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProofArtifact" (
    "id" UUID NOT NULL,
    "declarationId" UUID NOT NULL,
    "privateObjectRef" VARCHAR(500) NOT NULL,
    "contentType" VARCHAR(100) NOT NULL,
    "byteSize" INTEGER NOT NULL,
    "sha256" CHAR(64) NOT NULL,
    "uploadedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProofArtifact_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EventAssignment" (
    "id" UUID NOT NULL,
    "stockContributionId" UUID NOT NULL,
    "itemId" UUID NOT NULL,
    "proposedById" UUID NOT NULL,
    "ownerDecidedById" UUID,
    "commitmentId" UUID,
    "quantity" DECIMAL(14,3) NOT NULL,
    "status" "EventAssignmentStatus" NOT NULL DEFAULT 'PROPOSED',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ownerDecidedAt" TIMESTAMPTZ(3),

    CONSTRAINT "EventAssignment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VolunteerAssignment" (
    "id" UUID NOT NULL,
    "missionId" UUID NOT NULL,
    "membershipId" UUID NOT NULL,
    "status" "VolunteerAssignmentStatus" NOT NULL DEFAULT 'OFFERED',
    "offeredAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "acceptedAt" TIMESTAMPTZ(3),
    "endedAt" TIMESTAMPTZ(3),

    CONSTRAINT "VolunteerAssignment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "UrgencyAssessment" (
    "id" UUID NOT NULL,
    "requestId" UUID NOT NULL,
    "ruleVersion" VARCHAR(50) NOT NULL,
    "safeInputSnapshot" JSONB NOT NULL,
    "score" DECIMAL(5,2) NOT NULL,
    "scoreBreakdown" JSONB NOT NULL,
    "explanation" TEXT NOT NULL,
    "assessedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "overrideById" UUID,
    "overrideScore" DECIMAL(5,2),
    "overrideReason" TEXT,
    "overriddenAt" TIMESTAMPTZ(3),

    CONSTRAINT "UrgencyAssessment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AgentRecommendation" (
    "id" UUID NOT NULL,
    "eventId" UUID,
    "itemId" UUID,
    "type" "RecommendationType" NOT NULL,
    "status" "RecommendationStatus" NOT NULL DEFAULT 'PENDING',
    "ruleVersion" VARCHAR(50) NOT NULL,
    "safeInputSnapshot" JSONB NOT NULL,
    "proposedAction" JSONB NOT NULL,
    "scoreBreakdown" JSONB,
    "explanation" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AgentRecommendation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "HumanDecision" (
    "id" UUID NOT NULL,
    "recommendationId" UUID NOT NULL,
    "reviewerId" UUID NOT NULL,
    "outcome" "DecisionOutcome" NOT NULL,
    "reason" TEXT NOT NULL,
    "decidedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "HumanDecision_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RecommendationExecution" (
    "id" UUID NOT NULL,
    "decisionId" UUID NOT NULL,
    "assignmentId" UUID,
    "status" "ExecutionStatus" NOT NULL DEFAULT 'PENDING',
    "outcomeRef" VARCHAR(200),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMPTZ(3),

    CONSTRAINT "RecommendationExecution_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProviderOrder" (
    "id" UUID NOT NULL,
    "accountId" UUID NOT NULL,
    "walletId" UUID NOT NULL,
    "donationId" UUID,
    "purpose" "ProviderOrderPurpose" NOT NULL,
    "mode" "ProviderMode" NOT NULL,
    "provider" VARCHAR(50) NOT NULL,
    "externalOrderRef" VARCHAR(200),
    "status" "ProviderOrderStatus" NOT NULL DEFAULT 'PENDING',
    "myrAmount" DECIMAL(12,2) NOT NULL,
    "tokenAmount" DECIMAL(38,18),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "ProviderOrder_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TokenTransfer" (
    "id" UUID NOT NULL,
    "senderWalletId" UUID NOT NULL,
    "recipientWalletId" UUID NOT NULL,
    "chainTxHash" CHAR(66),
    "tokenAmount" DECIMAL(38,18) NOT NULL,
    "status" "SettlementStatus" NOT NULL DEFAULT 'PENDING',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "confirmedAt" TIMESTAMPTZ(3),

    CONSTRAINT "TokenTransfer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Donation" (
    "id" UUID NOT NULL,
    "itemId" UUID NOT NULL,
    "donorId" UUID NOT NULL,
    "transferId" UUID NOT NULL,
    "tokenAmount" DECIMAL(38,18) NOT NULL,
    "status" "SettlementStatus" NOT NULL DEFAULT 'PENDING',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "confirmedAt" TIMESTAMPTZ(3),

    CONSTRAINT "Donation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ActivityLog" (
    "id" UUID NOT NULL,
    "actorId" UUID,
    "action" VARCHAR(100) NOT NULL,
    "subjectType" VARCHAR(50) NOT NULL,
    "subjectId" UUID NOT NULL,
    "reason" TEXT,
    "safeBefore" JSONB,
    "safeAfter" JSONB,
    "correlationId" UUID,
    "occurredAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ActivityLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OutboxEvent" (
    "id" UUID NOT NULL,
    "activityId" UUID NOT NULL,
    "type" "OutboxEventType" NOT NULL,
    "safePayload" JSONB NOT NULL,
    "status" "DeliveryStatus" NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "availableAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastError" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processedAt" TIMESTAMPTZ(3),

    CONSTRAINT "OutboxEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AuditSubmission" (
    "id" UUID NOT NULL,
    "activityId" UUID NOT NULL,
    "eventType" "AuditEventType" NOT NULL,
    "payloadHash" CHAR(66) NOT NULL,
    "status" "DeliveryStatus" NOT NULL DEFAULT 'PENDING',
    "chainTxHash" CHAR(66),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "confirmedAt" TIMESTAMPTZ(3),

    CONSTRAINT "AuditSubmission_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Notification" (
    "id" UUID NOT NULL,
    "activityId" UUID,
    "recipientId" UUID NOT NULL,
    "type" "NotificationType" NOT NULL,
    "status" "DeliveryStatus" NOT NULL DEFAULT 'PENDING',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "readAt" TIMESTAMPTZ(3),

    CONSTRAINT "Notification_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Account_email_key" ON "Account"("email");

-- CreateIndex
CREATE UNIQUE INDEX "AuthSession_tokenHash_key" ON "AuthSession"("tokenHash");

-- CreateIndex
CREATE INDEX "AuthSession_accountId_idx" ON "AuthSession"("accountId");

-- CreateIndex
CREATE UNIQUE INDEX "Wallet_accountId_key" ON "Wallet"("accountId");

-- CreateIndex
CREATE UNIQUE INDEX "Wallet_organizationId_key" ON "Wallet"("organizationId");

-- CreateIndex
CREATE UNIQUE INDEX "Wallet_address_key" ON "Wallet"("address");

-- CreateIndex
CREATE INDEX "Wallet_controllerAccountId_idx" ON "Wallet"("controllerAccountId");

-- CreateIndex
CREATE INDEX "Organization_applicantId_idx" ON "Organization"("applicantId");

-- CreateIndex
CREATE INDEX "Organization_verificationStatus_idx" ON "Organization"("verificationStatus");

-- CreateIndex
CREATE INDEX "OrganizationMembership_organizationId_status_idx" ON "OrganizationMembership"("organizationId", "status");

-- CreateIndex
CREATE INDEX "OrganizationMembership_accountId_idx" ON "OrganizationMembership"("accountId");

-- CreateIndex
CREATE UNIQUE INDEX "ResourceCategory_code_key" ON "ResourceCategory"("code");

-- CreateIndex
CREATE INDEX "Event_status_idx" ON "Event"("status");

-- CreateIndex
CREATE INDEX "EventParticipation_eventId_status_idx" ON "EventParticipation"("eventId", "status");

-- CreateIndex
CREATE INDEX "EventParticipation_organizationId_idx" ON "EventParticipation"("organizationId");

-- CreateIndex
CREATE UNIQUE INDEX "OrganizationInventory_organizationId_categoryId_unit_locati_key" ON "OrganizationInventory"("organizationId", "categoryId", "unit", "locationId");

-- CreateIndex
CREATE INDEX "EventStockContribution_participationId_idx" ON "EventStockContribution"("participationId");

-- CreateIndex
CREATE INDEX "EventStockContribution_inventoryId_idx" ON "EventStockContribution"("inventoryId");

-- CreateIndex
CREATE INDEX "AidRequest_eventId_status_idx" ON "AidRequest"("eventId", "status");

-- CreateIndex
CREATE INDEX "AidRequest_submittedById_idx" ON "AidRequest"("submittedById");

-- CreateIndex
CREATE INDEX "AidRequest_requestingOrganizationId_idx" ON "AidRequest"("requestingOrganizationId");

-- CreateIndex
CREATE INDEX "RequestItem_requestId_idx" ON "RequestItem"("requestId");

-- CreateIndex
CREATE INDEX "RequestItem_categoryId_idx" ON "RequestItem"("categoryId");

-- CreateIndex
CREATE INDEX "RequestItem_fundsRecipientWalletId_idx" ON "RequestItem"("fundsRecipientWalletId");

-- CreateIndex
CREATE INDEX "Commitment_itemId_status_idx" ON "Commitment"("itemId", "status");

-- CreateIndex
CREATE INDEX "Commitment_contributorOrganizationId_idx" ON "Commitment"("contributorOrganizationId");

-- CreateIndex
CREATE UNIQUE INDEX "Mission_commitmentId_key" ON "Mission"("commitmentId");

-- CreateIndex
CREATE INDEX "Mission_status_idx" ON "Mission"("status");

-- CreateIndex
CREATE UNIQUE INDEX "CompletionDeclaration_commitmentId_key" ON "CompletionDeclaration"("commitmentId");

-- CreateIndex
CREATE INDEX "CompletionDeclaration_submittedById_idx" ON "CompletionDeclaration"("submittedById");

-- CreateIndex
CREATE INDEX "ProofArtifact_declarationId_idx" ON "ProofArtifact"("declarationId");

-- CreateIndex
CREATE UNIQUE INDEX "EventAssignment_commitmentId_key" ON "EventAssignment"("commitmentId");

-- CreateIndex
CREATE INDEX "EventAssignment_stockContributionId_idx" ON "EventAssignment"("stockContributionId");

-- CreateIndex
CREATE INDEX "EventAssignment_itemId_status_idx" ON "EventAssignment"("itemId", "status");

-- CreateIndex
CREATE INDEX "VolunteerAssignment_missionId_idx" ON "VolunteerAssignment"("missionId");

-- CreateIndex
CREATE INDEX "VolunteerAssignment_membershipId_status_idx" ON "VolunteerAssignment"("membershipId", "status");

-- CreateIndex
CREATE INDEX "UrgencyAssessment_requestId_assessedAt_idx" ON "UrgencyAssessment"("requestId", "assessedAt" DESC);

-- CreateIndex
CREATE INDEX "AgentRecommendation_eventId_status_idx" ON "AgentRecommendation"("eventId", "status");

-- CreateIndex
CREATE INDEX "AgentRecommendation_itemId_idx" ON "AgentRecommendation"("itemId");

-- CreateIndex
CREATE UNIQUE INDEX "HumanDecision_recommendationId_key" ON "HumanDecision"("recommendationId");

-- CreateIndex
CREATE INDEX "HumanDecision_reviewerId_idx" ON "HumanDecision"("reviewerId");

-- CreateIndex
CREATE UNIQUE INDEX "RecommendationExecution_decisionId_key" ON "RecommendationExecution"("decisionId");

-- CreateIndex
CREATE UNIQUE INDEX "RecommendationExecution_assignmentId_key" ON "RecommendationExecution"("assignmentId");

-- CreateIndex
CREATE UNIQUE INDEX "ProviderOrder_externalOrderRef_key" ON "ProviderOrder"("externalOrderRef");

-- CreateIndex
CREATE INDEX "ProviderOrder_accountId_idx" ON "ProviderOrder"("accountId");

-- CreateIndex
CREATE INDEX "ProviderOrder_walletId_idx" ON "ProviderOrder"("walletId");

-- CreateIndex
CREATE INDEX "ProviderOrder_donationId_idx" ON "ProviderOrder"("donationId");

-- CreateIndex
CREATE UNIQUE INDEX "TokenTransfer_chainTxHash_key" ON "TokenTransfer"("chainTxHash");

-- CreateIndex
CREATE INDEX "TokenTransfer_senderWalletId_idx" ON "TokenTransfer"("senderWalletId");

-- CreateIndex
CREATE INDEX "TokenTransfer_recipientWalletId_idx" ON "TokenTransfer"("recipientWalletId");

-- CreateIndex
CREATE INDEX "TokenTransfer_status_idx" ON "TokenTransfer"("status");

-- CreateIndex
CREATE UNIQUE INDEX "Donation_transferId_key" ON "Donation"("transferId");

-- CreateIndex
CREATE INDEX "Donation_itemId_status_idx" ON "Donation"("itemId", "status");

-- CreateIndex
CREATE INDEX "Donation_donorId_idx" ON "Donation"("donorId");

-- CreateIndex
CREATE INDEX "ActivityLog_subjectType_subjectId_occurredAt_idx" ON "ActivityLog"("subjectType", "subjectId", "occurredAt");

-- CreateIndex
CREATE INDEX "ActivityLog_actorId_occurredAt_idx" ON "ActivityLog"("actorId", "occurredAt");

-- CreateIndex
CREATE INDEX "ActivityLog_correlationId_idx" ON "ActivityLog"("correlationId");

-- CreateIndex
CREATE INDEX "OutboxEvent_status_availableAt_idx" ON "OutboxEvent"("status", "availableAt");

-- CreateIndex
CREATE INDEX "OutboxEvent_activityId_idx" ON "OutboxEvent"("activityId");

-- CreateIndex
CREATE UNIQUE INDEX "AuditSubmission_chainTxHash_key" ON "AuditSubmission"("chainTxHash");

-- CreateIndex
CREATE INDEX "AuditSubmission_status_idx" ON "AuditSubmission"("status");

-- CreateIndex
CREATE UNIQUE INDEX "AuditSubmission_activityId_eventType_key" ON "AuditSubmission"("activityId", "eventType");

-- CreateIndex
CREATE INDEX "Notification_recipientId_readAt_idx" ON "Notification"("recipientId", "readAt");

-- CreateIndex
CREATE INDEX "Notification_activityId_idx" ON "Notification"("activityId");

-- AddForeignKey
ALTER TABLE "AuthSession" ADD CONSTRAINT "AuthSession_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Wallet" ADD CONSTRAINT "Wallet_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Wallet" ADD CONSTRAINT "Wallet_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Wallet" ADD CONSTRAINT "Wallet_controllerAccountId_fkey" FOREIGN KEY ("controllerAccountId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Organization" ADD CONSTRAINT "Organization_applicantId_fkey" FOREIGN KEY ("applicantId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrganizationMembership" ADD CONSTRAINT "OrganizationMembership_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrganizationMembership" ADD CONSTRAINT "OrganizationMembership_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Event" ADD CONSTRAINT "Event_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EventParticipation" ADD CONSTRAINT "EventParticipation_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "Event"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EventParticipation" ADD CONSTRAINT "EventParticipation_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EventParticipation" ADD CONSTRAINT "EventParticipation_invitedById_fkey" FOREIGN KEY ("invitedById") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EventParticipation" ADD CONSTRAINT "EventParticipation_acceptedById_fkey" FOREIGN KEY ("acceptedById") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EventParticipation" ADD CONSTRAINT "EventParticipation_acceptedLeadId_fkey" FOREIGN KEY ("acceptedLeadId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrganizationInventory" ADD CONSTRAINT "OrganizationInventory_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrganizationInventory" ADD CONSTRAINT "OrganizationInventory_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "ResourceCategory"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrganizationInventory" ADD CONSTRAINT "OrganizationInventory_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "Location"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EventStockContribution" ADD CONSTRAINT "EventStockContribution_participationId_fkey" FOREIGN KEY ("participationId") REFERENCES "EventParticipation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EventStockContribution" ADD CONSTRAINT "EventStockContribution_inventoryId_fkey" FOREIGN KEY ("inventoryId") REFERENCES "OrganizationInventory"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AidRequest" ADD CONSTRAINT "AidRequest_submittedById_fkey" FOREIGN KEY ("submittedById") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AidRequest" ADD CONSTRAINT "AidRequest_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "Event"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AidRequest" ADD CONSTRAINT "AidRequest_requestingOrganizationId_fkey" FOREIGN KEY ("requestingOrganizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AidRequest" ADD CONSTRAINT "AidRequest_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "Location"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RequestItem" ADD CONSTRAINT "RequestItem_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "AidRequest"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RequestItem" ADD CONSTRAINT "RequestItem_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "ResourceCategory"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RequestItem" ADD CONSTRAINT "RequestItem_fundsRecipientWalletId_fkey" FOREIGN KEY ("fundsRecipientWalletId") REFERENCES "Wallet"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Commitment" ADD CONSTRAINT "Commitment_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "RequestItem"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Commitment" ADD CONSTRAINT "Commitment_contributorOrganizationId_fkey" FOREIGN KEY ("contributorOrganizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Commitment" ADD CONSTRAINT "Commitment_cancelledById_fkey" FOREIGN KEY ("cancelledById") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Mission" ADD CONSTRAINT "Mission_commitmentId_fkey" FOREIGN KEY ("commitmentId") REFERENCES "Commitment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CompletionDeclaration" ADD CONSTRAINT "CompletionDeclaration_commitmentId_fkey" FOREIGN KEY ("commitmentId") REFERENCES "Commitment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CompletionDeclaration" ADD CONSTRAINT "CompletionDeclaration_submittedById_fkey" FOREIGN KEY ("submittedById") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProofArtifact" ADD CONSTRAINT "ProofArtifact_declarationId_fkey" FOREIGN KEY ("declarationId") REFERENCES "CompletionDeclaration"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EventAssignment" ADD CONSTRAINT "EventAssignment_stockContributionId_fkey" FOREIGN KEY ("stockContributionId") REFERENCES "EventStockContribution"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EventAssignment" ADD CONSTRAINT "EventAssignment_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "RequestItem"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EventAssignment" ADD CONSTRAINT "EventAssignment_proposedById_fkey" FOREIGN KEY ("proposedById") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EventAssignment" ADD CONSTRAINT "EventAssignment_ownerDecidedById_fkey" FOREIGN KEY ("ownerDecidedById") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EventAssignment" ADD CONSTRAINT "EventAssignment_commitmentId_fkey" FOREIGN KEY ("commitmentId") REFERENCES "Commitment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VolunteerAssignment" ADD CONSTRAINT "VolunteerAssignment_missionId_fkey" FOREIGN KEY ("missionId") REFERENCES "Mission"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VolunteerAssignment" ADD CONSTRAINT "VolunteerAssignment_membershipId_fkey" FOREIGN KEY ("membershipId") REFERENCES "OrganizationMembership"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UrgencyAssessment" ADD CONSTRAINT "UrgencyAssessment_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "AidRequest"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UrgencyAssessment" ADD CONSTRAINT "UrgencyAssessment_overrideById_fkey" FOREIGN KEY ("overrideById") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AgentRecommendation" ADD CONSTRAINT "AgentRecommendation_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "Event"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AgentRecommendation" ADD CONSTRAINT "AgentRecommendation_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "RequestItem"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HumanDecision" ADD CONSTRAINT "HumanDecision_recommendationId_fkey" FOREIGN KEY ("recommendationId") REFERENCES "AgentRecommendation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HumanDecision" ADD CONSTRAINT "HumanDecision_reviewerId_fkey" FOREIGN KEY ("reviewerId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RecommendationExecution" ADD CONSTRAINT "RecommendationExecution_decisionId_fkey" FOREIGN KEY ("decisionId") REFERENCES "HumanDecision"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RecommendationExecution" ADD CONSTRAINT "RecommendationExecution_assignmentId_fkey" FOREIGN KEY ("assignmentId") REFERENCES "EventAssignment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProviderOrder" ADD CONSTRAINT "ProviderOrder_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProviderOrder" ADD CONSTRAINT "ProviderOrder_walletId_fkey" FOREIGN KEY ("walletId") REFERENCES "Wallet"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProviderOrder" ADD CONSTRAINT "ProviderOrder_donationId_fkey" FOREIGN KEY ("donationId") REFERENCES "Donation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TokenTransfer" ADD CONSTRAINT "TokenTransfer_senderWalletId_fkey" FOREIGN KEY ("senderWalletId") REFERENCES "Wallet"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TokenTransfer" ADD CONSTRAINT "TokenTransfer_recipientWalletId_fkey" FOREIGN KEY ("recipientWalletId") REFERENCES "Wallet"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Donation" ADD CONSTRAINT "Donation_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "RequestItem"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Donation" ADD CONSTRAINT "Donation_donorId_fkey" FOREIGN KEY ("donorId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Donation" ADD CONSTRAINT "Donation_transferId_fkey" FOREIGN KEY ("transferId") REFERENCES "TokenTransfer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ActivityLog" ADD CONSTRAINT "ActivityLog_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OutboxEvent" ADD CONSTRAINT "OutboxEvent_activityId_fkey" FOREIGN KEY ("activityId") REFERENCES "ActivityLog"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuditSubmission" ADD CONSTRAINT "AuditSubmission_activityId_fkey" FOREIGN KEY ("activityId") REFERENCES "ActivityLog"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_activityId_fkey" FOREIGN KEY ("activityId") REFERENCES "ActivityLog"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_recipientId_fkey" FOREIGN KEY ("recipientId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ───────────── Hand-written constraints Prisma cannot declare ─────────────

-- ───── S0 ─────

-- Wallet: exactly one owner; controller only for organization wallets.
ALTER TABLE "Wallet" ADD CONSTRAINT "Wallet_single_owner_chk"
  CHECK (num_nonnulls("accountId", "organizationId") = 1);
ALTER TABLE "Wallet" ADD CONSTRAINT "Wallet_controller_only_org_chk"
  CHECK ("controllerAccountId" IS NULL OR "organizationId" IS NOT NULL);
ALTER TABLE "Wallet" ADD CONSTRAINT "Wallet_address_format_chk"
  CHECK ("address" ~ '^0x[0-9a-f]{40}$');
ALTER TABLE "Wallet" ADD CONSTRAINT "Wallet_key_version_chk"
  CHECK ("keyVersion" >= 1);

-- Account: email already normalized by the backend.
ALTER TABLE "Account" ADD CONSTRAINT "Account_email_normalized_chk"
  CHECK ("email" = lower(btrim("email")));

-- AuthSession: SHA-256 digest length and sane expiry ordering.
ALTER TABLE "AuthSession" ADD CONSTRAINT "AuthSession_token_hash_len_chk"
  CHECK (octet_length("tokenHash") = 32);
ALTER TABLE "AuthSession" ADD CONSTRAINT "AuthSession_expiry_order_chk"
  CHECK ("idleExpiresAt" <= "absoluteExpiresAt");

-- ActivityLog: append-only.
CREATE FUNCTION activity_log_append_only() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'ActivityLog is append-only';
END;
$$;
CREATE TRIGGER "ActivityLog_append_only"
  BEFORE UPDATE OR DELETE ON "ActivityLog"
  FOR EACH ROW EXECUTE FUNCTION activity_log_append_only();

-- ───── S1 ─────

-- At most one active membership per account; no duplicate active pair.
CREATE UNIQUE INDEX "OrganizationMembership_one_active_per_account"
  ON "OrganizationMembership" ("accountId") WHERE "status" = 'ACTIVE';

-- ───── S2 ─────

CREATE UNIQUE INDEX "EventParticipation_one_active_lead"
  ON "EventParticipation" ("eventId") WHERE "role" = 'LEAD' AND "status" = 'ACTIVE';
CREATE UNIQUE INDEX "EventParticipation_one_open_per_org"
  ON "EventParticipation" ("eventId", "organizationId") WHERE "status" IN ('PENDING', 'ACTIVE');

ALTER TABLE "OrganizationInventory" ADD CONSTRAINT "OrganizationInventory_nonneg_chk"
  CHECK ("availableQuantity" >= 0);
ALTER TABLE "EventStockContribution" ADD CONSTRAINT "EventStockContribution_qty_chk"
  CHECK ("contributedQuantity" > 0 AND "remainingQuantity" >= 0
         AND "remainingQuantity" <= "contributedQuantity");

-- ───── S3 ─────

ALTER TABLE "RequestItem" ADD CONSTRAINT "RequestItem_target_positive_chk"
  CHECK ("targetQuantity" > 0);
ALTER TABLE "RequestItem" ADD CONSTRAINT "RequestItem_funds_recipient_chk"
  CHECK (("type" = 'FUNDS') = ("fundsRecipientWalletId" IS NOT NULL));
ALTER TABLE "Location" ADD CONSTRAINT "Location_malaysia_bbox_chk"
  CHECK ("latitude" BETWEEN 0.8 AND 7.5 AND "longitude" BETWEEN 99.5 AND 119.5);

-- ───── S4 ─────

ALTER TABLE "Commitment" ADD CONSTRAINT "Commitment_qty_chk"
  CHECK ("acceptedQuantity" > 0
         AND ("cancelledQuantity" = 0 OR "cancelledQuantity" = "acceptedQuantity"));
ALTER TABLE "Commitment" ADD CONSTRAINT "Commitment_cancel_fields_chk"
  CHECK (("status" = 'CANCELLED') =
         ("cancelledAt" IS NOT NULL AND "cancelledById" IS NOT NULL
          AND "cancellationReason" IS NOT NULL AND "cancelledQuantity" = "acceptedQuantity"));
ALTER TABLE "EventAssignment" ADD CONSTRAINT "EventAssignment_qty_chk"
  CHECK ("quantity" > 0);
ALTER TABLE "EventAssignment" ADD CONSTRAINT "EventAssignment_commitment_on_accept_chk"
  CHECK (("status" = 'OWNER_ACCEPTED') = ("commitmentId" IS NOT NULL));

CREATE UNIQUE INDEX "VolunteerAssignment_one_open"
  ON "VolunteerAssignment" ("missionId", "membershipId") WHERE "status" IN ('OFFERED', 'ACCEPTED');

-- ───── S6 ─────

ALTER TABLE "TokenTransfer" ADD CONSTRAINT "TokenTransfer_distinct_wallets_chk"
  CHECK ("senderWalletId" <> "recipientWalletId");
ALTER TABLE "TokenTransfer" ADD CONSTRAINT "TokenTransfer_amount_chk"
  CHECK ("tokenAmount" > 0);
ALTER TABLE "TokenTransfer" ADD CONSTRAINT "TokenTransfer_confirmed_hash_chk"
  CHECK ("status" <> 'CONFIRMED' OR ("chainTxHash" IS NOT NULL AND "confirmedAt" IS NOT NULL));
ALTER TABLE "Donation" ADD CONSTRAINT "Donation_amount_chk"
  CHECK ("tokenAmount" > 0);
ALTER TABLE "ProviderOrder" ADD CONSTRAINT "ProviderOrder_amount_chk"
  CHECK ("myrAmount" > 0);

-- Cross-row rules enforced in the service layer inside the same transaction
-- (row locks, not SQL): item balance (completed + reserved <= target), stock
-- deduction, controller is an active ORG_ADMIN of the owning organization,
-- request event = stock participation event, donation transfer recipient =
-- item.fundsRecipientWalletId, claimedQuantity = acceptedQuantity.
