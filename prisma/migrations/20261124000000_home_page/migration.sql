-- Home page: featured events for the hero, and a town or district for each public place.

-- Set while the system admin features the event; at most five at a time (service check).
ALTER TABLE "Event" ADD COLUMN "featuredAt" TIMESTAMPTZ(3);
CREATE INDEX "Event_featuredAt_idx" ON "Event"("featuredAt");

-- The town or district shown on public cards and the home map.
ALTER TABLE "Location" ADD COLUMN "area" VARCHAR(100);

-- Backfill from the address: the part before the last comma, without a leading postcode
-- ("Jalan Mahmood, Kota Bharu, Kelantan" -> "Kota Bharu"). The seed sets it explicitly.
UPDATE "Location"
SET "area" = NULLIF(btrim(regexp_replace(parts[array_length(parts, 1) - 1], '^\s*\d{5}\s*', '')), '')
FROM (SELECT "id" AS location_id, string_to_array("publicAddress", ',') AS parts FROM "Location") AS split
WHERE "Location"."id" = split.location_id AND array_length(parts, 1) >= 2;
