-- At most one PENDING organization application per applicant. A partial index, so
-- earlier REJECTED rows and a VERIFIED organization do not block a new application.
CREATE UNIQUE INDEX "Organization_one_pending_per_applicant"
  ON "Organization" ("applicantId") WHERE "verificationStatus" = 'PENDING';
