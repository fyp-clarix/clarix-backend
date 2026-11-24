-- People-based services are counted in people (head count), and transport by the kind of vehicle,
-- so a request for "2 boat" can only be filled from boat stock through the existing unit match
-- (2026-11-25 decision). Seeded lookup rows are updated in place, by code.
UPDATE "ResourceCategory" SET "allowedUnits" = ARRAY['person']
 WHERE "code" IN ('CLEANUP', 'PHYSICAL_ASSISTANCE', 'MEDICAL_ASSISTANCE');
UPDATE "ResourceCategory" SET "allowedUnits" = ARRAY['truck', 'van', 'boat']
 WHERE "code" = 'TRANSPORT';

-- Rows already using the old units take the new unit and keep their number. A person-hour figure is
-- not a head count and a trip is not a vehicle, so the numbers no longer mean quite the same thing;
-- only synthetic demo data exists, so it is left for people to correct by editing.
UPDATE "OrganizationInventory" SET "unit" = 'person'
 WHERE "unit" = 'person-hour'
   AND "categoryId" IN (SELECT "id" FROM "ResourceCategory" WHERE "code" IN ('CLEANUP', 'PHYSICAL_ASSISTANCE', 'MEDICAL_ASSISTANCE'));
UPDATE "OrganizationInventory" SET "unit" = 'truck'
 WHERE "unit" = 'trip'
   AND "categoryId" IN (SELECT "id" FROM "ResourceCategory" WHERE "code" = 'TRANSPORT');
UPDATE "RequestItem" SET "unit" = 'person'
 WHERE "unit" = 'person-hour'
   AND "categoryId" IN (SELECT "id" FROM "ResourceCategory" WHERE "code" IN ('CLEANUP', 'PHYSICAL_ASSISTANCE', 'MEDICAL_ASSISTANCE'));
UPDATE "RequestItem" SET "unit" = 'truck'
 WHERE "unit" = 'trip'
   AND "categoryId" IN (SELECT "id" FROM "ResourceCategory" WHERE "code" = 'TRANSPORT');
