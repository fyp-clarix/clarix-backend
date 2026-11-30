-- Appeals: a funds-only aid request outside any event (2026-12-01).
-- An appeal has no event; that it holds only FUNDS items is enforced by the request service.
ALTER TABLE "AidRequest" ALTER COLUMN "eventId" DROP NOT NULL;

CREATE INDEX "AidRequest_status_createdAt_idx" ON "AidRequest"("status", "createdAt");
