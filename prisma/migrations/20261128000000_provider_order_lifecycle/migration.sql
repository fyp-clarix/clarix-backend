-- An off-ramp's fiat payout is known only once Transak quotes it; its TRNSK amount is known up front.
-- An on-ramp is the reverse until its delivery is verified on-chain.
ALTER TABLE "ProviderOrder" ALTER COLUMN "fiatAmount" DROP NOT NULL;
ALTER TABLE "ProviderOrder" ADD CONSTRAINT "ProviderOrder_amounts_chk" CHECK (
  ("purpose" = 'ON_RAMP' AND "fiatAmount" IS NOT NULL)
  OR ("purpose" = 'OFF_RAMP' AND "tokenAmount" IS NOT NULL)
);

-- Off-ramp deposit: claimed before the transfer is signed, so a crash between signing and saving the
-- hash leaves the claim in place and the deposit is never sent twice.
ALTER TABLE "ProviderOrder" ADD COLUMN "depositStartedAt" TIMESTAMPTZ(3);
ALTER TABLE "ProviderOrder" ADD CONSTRAINT "ProviderOrder_deposit_started_chk" CHECK (
  ("depositStartedAt" IS NULL OR ("purpose" = 'OFF_RAMP' AND "depositAddress" IS NOT NULL))
  AND ("depositTxHash" IS NULL OR "depositStartedAt" IS NOT NULL)
);
