-- S2: an event has at most one PENDING lead invitation at a time. If it is declined, the system
-- admin invites another organization. Prisma's schema cannot express a partial index, so it lives here.
CREATE UNIQUE INDEX "EventParticipation_one_pending_lead"
  ON "EventParticipation" ("eventId") WHERE "role" = 'LEAD' AND "status" = 'PENDING';
