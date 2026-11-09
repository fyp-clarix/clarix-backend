-- Low-stock thresholds for the demo organizations' stock (npm run db:seed:demo), so an already
-- seeded database gets them too. Matches no rows until the demo seed has run.
-- Only fills empty thresholds, so a value changed later is left alone.
UPDATE "OrganizationInventory" AS i
SET "lowStockThreshold" = v.threshold
FROM (VALUES
  ('Pertubuhan Bantuan Contoh Kelantan (demo)', 'Family food pack',    80.000::decimal(14, 3)),
  ('Pertubuhan Bantuan Contoh Kelantan (demo)', 'Rice',                200.000),
  ('Pertubuhan Bantuan Contoh Kelantan (demo)', 'Bottled water 1.5 L', 100.000),
  ('Pertubuhan Bantuan Contoh Kelantan (demo)', 'Paracetamol 500 mg',  20.000),
  ('Pertubuhan Bantuan Contoh Kelantan (demo)', 'Sterile bandages',    50.000),
  ('Pertubuhan Bantuan Contoh Kelantan (demo)', 'First aid kit',       10.000),
  ('Pertubuhan Bantuan Contoh Kelantan (demo)', 'Flood cleanup crew',  30.000),
  ('Agensi Bantuan Contoh Terengganu (demo)',   'Instant noodles',     300.000),
  ('Agensi Bantuan Contoh Terengganu (demo)',   'Bottled water 1.5 L', 150.000),
  ('Agensi Bantuan Contoh Terengganu (demo)',   'Family tent',         10.000),
  ('Agensi Bantuan Contoh Terengganu (demo)',   '4WD supply truck',    30.000)
) AS v(organization, item, threshold)
JOIN "Organization" AS o ON o."name" = v.organization
WHERE i."organizationId" = o."id" AND i."name" = v.item AND i."lowStockThreshold" IS NULL;
