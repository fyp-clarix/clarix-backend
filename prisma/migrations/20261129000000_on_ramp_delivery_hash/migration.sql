-- On-ramp: the Sepolia transaction in which Transak delivered the TRNSK, kept once it is verified on-chain, so the
-- buyer's own trail links it. Unique, so one delivery can never confirm two orders.
ALTER TABLE "ProviderOrder" ADD COLUMN "deliveryTxHash" CHAR(66);
CREATE UNIQUE INDEX "ProviderOrder_deliveryTxHash_key" ON "ProviderOrder"("deliveryTxHash");
ALTER TABLE "ProviderOrder" ADD CONSTRAINT "ProviderOrder_delivery_chk" CHECK (
  "deliveryTxHash" IS NULL
  OR ("purpose" = 'ON_RAMP' AND "status" = 'CONFIRMED' AND "deliveryTxHash" ~ '^0x[0-9a-f]{64}$')
);
