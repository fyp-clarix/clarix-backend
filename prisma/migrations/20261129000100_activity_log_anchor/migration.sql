-- S7: the append-only activity log is anchored on Sepolia in batches (ClarixAnchor v2). A batch is a Merkle tree
-- of activity-log entries; only its root goes on-chain. AnchorLeaf records which batch holds each entry, so the
-- activity log itself is never updated.

CREATE TABLE "AnchorBatch" (
    "id" UUID NOT NULL,
    -- The ClarixAnchor deployment (lower-case hex); batch numbers are consecutive per contract.
    "contractAddress" VARCHAR(42) NOT NULL,
    "number" INTEGER NOT NULL,
    "root" CHAR(66) NOT NULL,
    "leafCount" INTEGER NOT NULL,
    "status" "DeliveryStatus" NOT NULL DEFAULT 'PENDING',
    "chainTxHash" CHAR(66),
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "lastError" VARCHAR(500),
    "nextAttemptAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "anchoredAt" TIMESTAMPTZ(3),

    CONSTRAINT "AnchorBatch_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "AnchorBatch_values_chk" CHECK (
        "contractAddress" ~ '^0x[0-9a-f]{40}$'
        AND "number" >= 0
        AND "leafCount" > 0
        AND "attempts" >= 0
        AND "root" ~ '^0x[0-9a-f]{64}$'
        AND ("chainTxHash" IS NULL OR "chainTxHash" ~ '^0x[0-9a-f]{64}$')
    ),
    -- Anchored means confirmed on-chain at a known time.
    CONSTRAINT "AnchorBatch_anchored_chk" CHECK (("status" = 'SUCCEEDED') = ("anchoredAt" IS NOT NULL))
);

CREATE UNIQUE INDEX "AnchorBatch_contractAddress_number_key" ON "AnchorBatch"("contractAddress", "number");
CREATE UNIQUE INDEX "AnchorBatch_chainTxHash_key" ON "AnchorBatch"("chainTxHash");
CREATE INDEX "AnchorBatch_status_idx" ON "AnchorBatch"("status");

CREATE TABLE "AnchorLeaf" (
    -- One leaf per activity-log entry, ever.
    "activityId" UUID NOT NULL,
    "batchId" UUID NOT NULL,
    "leafIndex" INTEGER NOT NULL,
    -- Random per entry and never published for private entries, so a proof's neighbouring hashes can't be
    -- matched against guessed private entries.
    "salt" CHAR(66) NOT NULL,
    "privateDigest" CHAR(66) NOT NULL,
    "leafHash" CHAR(66) NOT NULL,

    CONSTRAINT "AnchorLeaf_pkey" PRIMARY KEY ("activityId"),
    CONSTRAINT "AnchorLeaf_values_chk" CHECK (
        "leafIndex" >= 0
        AND "salt" ~ '^0x[0-9a-f]{64}$'
        AND "privateDigest" ~ '^0x[0-9a-f]{64}$'
        AND "leafHash" ~ '^0x[0-9a-f]{64}$'
    )
);

CREATE UNIQUE INDEX "AnchorLeaf_batchId_leafIndex_key" ON "AnchorLeaf"("batchId", "leafIndex");

ALTER TABLE "AnchorLeaf" ADD CONSTRAINT "AnchorLeaf_activityId_fkey" FOREIGN KEY ("activityId") REFERENCES "ActivityLog"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "AnchorLeaf" ADD CONSTRAINT "AnchorLeaf_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "AnchorBatch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- As every table: only the backend (the table owner) reads or writes them.
ALTER TABLE "AnchorBatch" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "AnchorLeaf" ENABLE ROW LEVEL SECURITY;
