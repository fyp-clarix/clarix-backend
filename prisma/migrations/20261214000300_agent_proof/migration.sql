-- The delivery evidence review (evidence-v1, 2026-12-14) compares proof photos by fingerprint only: each photo's
-- SHA-256, size, type and upload time. Never the private object reference, so the agents can't fetch a photo.
CREATE VIEW agent.proof AS
  SELECT "id", "declarationId", "contentType", "byteSize", "sha256", "uploadedAt" FROM "ProofArtifact";
GRANT SELECT ON agent.proof TO clarix_agent_reader;

CREATE INDEX "ProofArtifact_sha256_idx" ON "ProofArtifact"("sha256");
