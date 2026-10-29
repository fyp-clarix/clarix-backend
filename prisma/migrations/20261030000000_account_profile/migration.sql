-- Account display name (required) and optional private phone number.
-- Existing rows get the e-mail local part as a placeholder display name.
ALTER TABLE "Account" ADD COLUMN "displayName" VARCHAR(100);
UPDATE "Account" SET "displayName" = left(split_part("email", '@', 1), 100);
ALTER TABLE "Account" ALTER COLUMN "displayName" SET NOT NULL;
ALTER TABLE "Account" ADD COLUMN "phone" VARCHAR(16);

ALTER TABLE "Account" ADD CONSTRAINT "Account_display_name_chk"
  CHECK ("displayName" = btrim("displayName") AND "displayName" <> '');
ALTER TABLE "Account" ADD CONSTRAINT "Account_phone_e164_chk"
  CHECK ("phone" IS NULL OR "phone" ~ '^\+[1-9][0-9]{6,14}$');
