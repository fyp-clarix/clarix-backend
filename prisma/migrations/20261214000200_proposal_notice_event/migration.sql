-- Proposal notices open their event's Allocation tab (2026-12-14): new ones carry the event's id in their params.
-- This gives the ones already sent the same id, so they stop falling back to the Missions page. Data only.
UPDATE "Notification" AS n
SET "params" = n."params" || jsonb_build_object('eventId', r."eventId")
FROM "EventAssignment" AS a
JOIN "RequestItem" AS i ON i."id" = a."itemId"
JOIN "AidRequest" AS r ON r."id" = i."requestId"
WHERE n."subjectType" = 'EventAssignment'
  AND n."subjectId" = a."id"
  AND r."eventId" IS NOT NULL
  AND NOT (n."params" ? 'eventId');
