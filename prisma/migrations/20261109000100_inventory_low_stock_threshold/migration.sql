-- The quantity at or below which this stock row counts as running low. NULL means no alert.
ALTER TABLE "OrganizationInventory" ADD COLUMN "lowStockThreshold" DECIMAL(14,3);

-- Hand-written because Prisma cannot express CHECK constraints.
ALTER TABLE "OrganizationInventory"
  ADD CONSTRAINT "OrganizationInventory_lowStockThreshold_positive"
  CHECK ("lowStockThreshold" IS NULL OR "lowStockThreshold" > 0);
