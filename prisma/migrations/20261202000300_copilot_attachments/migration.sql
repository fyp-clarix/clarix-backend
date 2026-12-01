-- Copilot chat attachments (2026-12-01): images a user attaches in a conversation, and the actions that upload them.
-- AlterTable
ALTER TABLE "PendingAction" ADD COLUMN     "attachmentIds" UUID[] DEFAULT ARRAY[]::UUID[],
ADD COLUMN     "uploadField" VARCHAR(20);

-- CreateTable
CREATE TABLE "CopilotAttachment" (
    "id" UUID NOT NULL,
    "threadId" UUID NOT NULL,
    "accountId" UUID NOT NULL,
    "objectRef" VARCHAR(200) NOT NULL,
    "contentType" VARCHAR(100) NOT NULL,
    "byteSize" INTEGER NOT NULL,
    "sha256" VARCHAR(64) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CopilotAttachment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CopilotAttachment_threadId_createdAt_idx" ON "CopilotAttachment"("threadId", "createdAt");

-- AddForeignKey
ALTER TABLE "CopilotAttachment" ADD CONSTRAINT "CopilotAttachment_threadId_fkey" FOREIGN KEY ("threadId") REFERENCES "CopilotThread"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

