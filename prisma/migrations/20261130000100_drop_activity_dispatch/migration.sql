-- S8 (revised 2026-11-30): notifications are written by DomainEventService inside each action's own
-- transaction, so no dispatcher reads the activity log afterwards and nothing needs marking as handled.
DROP TABLE "ActivityDispatch";
