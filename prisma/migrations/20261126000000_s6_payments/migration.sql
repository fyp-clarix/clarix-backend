-- S6 payments: organization wallets without a single controller, and provider orders that record
-- what Transak reports.

-- Any active ORG_ADMIN or LEAD_COORDINATOR of the organization authorizes its wallet (2026-11-26),
-- checked from memberships when they act, so the single designated controller goes.
ALTER TABLE "Wallet" DROP CONSTRAINT "Wallet_controller_only_org_chk";
ALTER TABLE "Wallet" DROP CONSTRAINT "Wallet_controllerAccountId_fkey";
DROP INDEX "Wallet_controllerAccountId_idx";
ALTER TABLE "Wallet" DROP COLUMN "controllerAccountId";

-- The fiat leg may fall back from MYR to another staging currency, labelled; the amount keeps its rows.
ALTER TABLE "ProviderOrder" RENAME COLUMN "myrAmount" TO "fiatAmount";
ALTER TABLE "ProviderOrder" RENAME CONSTRAINT "ProviderOrder_amount_chk" TO "ProviderOrder_fiat_amount_chk";
ALTER TABLE "ProviderOrder" ADD COLUMN "fiatCurrency" CHAR(3) NOT NULL DEFAULT 'MYR';
ALTER TABLE "ProviderOrder" ADD CONSTRAINT "ProviderOrder_fiat_currency_chk" CHECK ("fiatCurrency" ~ '^[A-Z]{3}$');

-- The provider's own status as reported, beside ours.
ALTER TABLE "ProviderOrder" ADD COLUMN "providerStatus" VARCHAR(50);

-- Off-ramp: where the TRNSK went (Transak's deposit address, not one of our wallets) and the transfer
-- that sent it. Unique, so one transfer can never settle two orders.
ALTER TABLE "ProviderOrder" ADD COLUMN "depositAddress" VARCHAR(42);
ALTER TABLE "ProviderOrder" ADD COLUMN "depositTxHash" CHAR(66);
CREATE UNIQUE INDEX "ProviderOrder_depositTxHash_key" ON "ProviderOrder"("depositTxHash");
ALTER TABLE "ProviderOrder" ADD CONSTRAINT "ProviderOrder_deposit_chk" CHECK (
  ("depositAddress" IS NULL AND "depositTxHash" IS NULL)
  OR ("purpose" = 'OFF_RAMP' AND "depositAddress" ~ '^0x[0-9a-f]{40}$'
      AND ("depositTxHash" IS NULL OR "depositTxHash" ~ '^0x[0-9a-f]{64}$'))
);
