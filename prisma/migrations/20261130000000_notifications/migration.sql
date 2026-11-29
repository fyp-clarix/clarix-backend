-- S8: stored notifications, and which activity-log entries the dispatcher has handled. The dispatcher reads
-- committed entries without an ActivityDispatch row, writes their notifications and that row in one
-- transaction, then publishes live updates (Redis pub/sub). The activity log itself is never updated.

-- The initial Notification table (a category and a delivery status, never used by the app) is reshaped: one
-- row per notification fired for one recipient. Its rows were synthetic demo-seed data only.
DELETE FROM "Notification";

DROP INDEX "Notification_recipientId_readAt_idx";
ALTER TABLE "Notification" DROP COLUMN "type", DROP COLUMN "status";
DROP TYPE "NotificationType";

CREATE TYPE "NotificationKind" AS ENUM ('INFO', 'ACTION');

ALTER TABLE "Notification"
    ADD COLUMN "kind" "NotificationKind" NOT NULL,
    -- What happened, e.g. DONATION_RECEIVED; the text is built from it, so wording needs no migration.
    ADD COLUMN "type" VARCHAR(60) NOT NULL,
    -- What it links to.
    ADD COLUMN "subjectType" VARCHAR(50) NOT NULL,
    ADD COLUMN "subjectId" UUID NOT NULL,
    -- Only the safe values the text needs (names, amounts, counts): never emails, reasons or addresses.
    ADD COLUMN "params" JSONB NOT NULL DEFAULT '{}',
    -- Where it came from, so it fires once: "activity:<id>" for an activity-log entry, or a key of its own for
    -- an event the log doesn't record (a target met, stock below its alert level, a health alert).
    ADD COLUMN "sourceKey" VARCHAR(200) NOT NULL,
    ADD CONSTRAINT "Notification_values_chk" CHECK (
        "type" ~ '^[A-Z][A-Z0-9_]*$'
        AND jsonb_typeof("params") = 'object'
        AND ("readAt" IS NULL OR "readAt" >= "createdAt")
    );

CREATE UNIQUE INDEX "Notification_recipientId_type_sourceKey_key" ON "Notification"("recipientId", "type", "sourceKey");
CREATE INDEX "Notification_recipientId_createdAt_idx" ON "Notification"("recipientId", "createdAt" DESC);
-- The unread count.
CREATE INDEX "Notification_unread_idx" ON "Notification"("recipientId") WHERE "readAt" IS NULL;

CREATE TABLE "ActivityDispatch" (
    "activityId" UUID NOT NULL,
    "dispatchedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ActivityDispatch_pkey" PRIMARY KEY ("activityId")
);

ALTER TABLE "ActivityDispatch" ADD CONSTRAINT "ActivityDispatch_activityId_fkey" FOREIGN KEY ("activityId") REFERENCES "ActivityLog"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Entries written before S8 are history: marked handled, so nobody is notified about them.
INSERT INTO "ActivityDispatch" ("activityId") SELECT "id" FROM "ActivityLog";

-- As every table: only the backend (the table owner) reads or writes it.
ALTER TABLE "ActivityDispatch" ENABLE ROW LEVEL SECURITY;
