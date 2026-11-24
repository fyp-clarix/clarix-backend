-- Lookup data for S1: resource categories and public Malaysian places.
-- Idempotent: fixed ids, so re-running updates rows in place instead of duplicating them.
-- Run with `npm run db:seed:lookup` (uses DATABASE_URL). Places are real public venues only,
-- never a household or beneficiary address. A postcode is included only where a
-- source confirmed it.

INSERT INTO "ResourceCategory" ("id", "code", "name", "supportedType", "allowedUnits", "active") VALUES
  ('019a4b00-0000-7000-8000-000000000001', 'FOOD',                'Food',                          'GOODS',   ARRAY['kg', 'pack'], true),
  ('019a4b00-0000-7000-8000-000000000002', 'WATER',               'Drinking water',                'GOODS',   ARRAY['litre', 'bottle'], true),
  ('019a4b00-0000-7000-8000-000000000003', 'MEDICAL_SUPPLIES',    'Medicine and medical supplies', 'GOODS',   ARRAY['box', 'kit'], true),
  ('019a4b00-0000-7000-8000-000000000004', 'SHELTER_SUPPLIES',    'Shelter supplies',              'GOODS',   ARRAY['piece', 'set'], true),
  ('019a4b00-0000-7000-8000-000000000005', 'CLOTHING',            'Clothing',                      'GOODS',   ARRAY['piece', 'set'], true),
  ('019a4b00-0000-7000-8000-000000000006', 'HYGIENE',             'Hygiene items',                 'GOODS',   ARRAY['pack', 'kit'], true),
  ('019a4b00-0000-7000-8000-000000000007', 'CLEANUP',             'Cleanup',                       'SERVICE', ARRAY['person'], true),
  ('019a4b00-0000-7000-8000-000000000008', 'TRANSPORT',           'Transport',                     'SERVICE', ARRAY['truck', 'van', 'boat'], true),
  ('019a4b00-0000-7000-8000-000000000009', 'PHYSICAL_ASSISTANCE', 'Physical assistance',           'SERVICE', ARRAY['person'], true),
  ('019a4b00-0000-7000-8000-000000000010', 'MEDICAL_ASSISTANCE',  'Medical assistance',            'SERVICE', ARRAY['person'], true),
  ('019a4b00-0000-7000-8000-000000000011', 'MONETARY',            'Monetary donation',             'FUNDS',   ARRAY['TRNSK'], true)
ON CONFLICT ("code") DO UPDATE SET
  "name"          = EXCLUDED."name",
  "supportedType" = EXCLUDED."supportedType",
  "allowedUnits"  = EXCLUDED."allowedUnits",
  "active"        = EXCLUDED."active";

INSERT INTO "Location" ("id", "name", "publicAddress", "area", "latitude", "longitude", "sourceRef") VALUES
  ('019a4b00-0000-7000-8000-000000000101', 'Bukit Jalil National Stadium',
   'Jalan Barat, Bukit Jalil, 57000 Kuala Lumpur', 'Bukit Jalil', 3.054722, 101.691389,
   'https://en.wikipedia.org/wiki/Bukit_Jalil_National_Stadium'),
  ('019a4b00-0000-7000-8000-000000000102', 'Sultan Muhammad IV Stadium',
   'Jalan Mahmood, Kota Bharu, Kelantan', 'Kota Bharu', 6.123889, 102.243333,
   'https://en.wikipedia.org/wiki/Sultan_Muhammad_IV_Stadium'),
  ('019a4b00-0000-7000-8000-000000000103', 'Sultan Mizan Zainal Abidin Stadium',
   'Gong Badak, off Jalan Lapangan Terbang, Kuala Nerus, Terengganu', 'Kuala Nerus', 5.372778, 103.106389,
   'https://en.wikipedia.org/wiki/Sultan_Mizan_Zainal_Abidin_Stadium'),
  ('019a4b00-0000-7000-8000-000000000104', 'Darul Makmur Stadium',
   'Jalan Stadium, Kuantan, Pahang', 'Kuantan', 3.814722, 103.323889,
   'https://en.wikipedia.org/wiki/Darul_Makmur_Stadium')
ON CONFLICT ("id") DO UPDATE SET
  "name"          = EXCLUDED."name",
  "publicAddress" = EXCLUDED."publicAddress",
  "area"          = EXCLUDED."area",
  "latitude"      = EXCLUDED."latitude",
  "longitude"     = EXCLUDED."longitude",
  "sourceRef"     = EXCLUDED."sourceRef";
