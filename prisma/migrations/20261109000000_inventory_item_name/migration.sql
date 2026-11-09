-- Name what an inventory row holds, so different items in one category stay separate rows.
ALTER TABLE "OrganizationInventory" ADD COLUMN "name" VARCHAR(100);

-- Existing rows have no item name; their category name is the closest description.
UPDATE "OrganizationInventory" AS i
SET "name" = c."name"
FROM "ResourceCategory" AS c
WHERE c."id" = i."categoryId";

ALTER TABLE "OrganizationInventory" ALTER COLUMN "name" SET NOT NULL;

DROP INDEX "OrganizationInventory_organizationId_categoryId_unit_locati_key";

-- Hand-written because Prisma cannot express lower(): "Rice" and "rice" are the same item.
CREATE UNIQUE INDEX "OrganizationInventory_one_row_per_item"
  ON "OrganizationInventory" ("organizationId", "categoryId", lower("name"), "unit", "locationId");
