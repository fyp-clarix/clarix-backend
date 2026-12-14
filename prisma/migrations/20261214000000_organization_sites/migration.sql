-- Organization sites (2026-12-14): an organization declares its own sites (warehouse, office) when it applies, as
-- Location rows it owns. Null keeps the shared public places. Its inventory is then held at those sites.
-- AlterTable
ALTER TABLE "Location" ADD COLUMN     "organizationId" UUID;

-- CreateIndex
CREATE INDEX "Location_organizationId_idx" ON "Location"("organizationId");

-- AddForeignKey
ALTER TABLE "Location" ADD CONSTRAINT "Location_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
