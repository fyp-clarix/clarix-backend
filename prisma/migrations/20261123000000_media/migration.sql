-- Optional pictures. Each column holds an object key in the public "media" bucket (a random UUID name,
-- so it can't be guessed); NULL shows the placeholder. Completion proof uses ProofArtifact and the
-- private "proofs" bucket instead.
ALTER TABLE "Account" ADD COLUMN "avatarKey" VARCHAR(200);
ALTER TABLE "Organization" ADD COLUMN "logoKey" VARCHAR(200);
ALTER TABLE "Event" ADD COLUMN "coverKey" VARCHAR(200);
ALTER TABLE "OrganizationInventory" ADD COLUMN "imageKey" VARCHAR(200);
