import { z } from 'zod';
import { ChainNetwork } from '../../../generated/prisma/enums.js';

const hash = z.string().regex(/^0x[0-9a-f]{64}$/);
const address = z.string().regex(/^0x[0-9a-f]{40}$/);

// One anchored batch: its Merkle root as stored on the ClarixAnchor contract.
export const anchorBatchSchema = z.strictObject({
  batchNumber: z.number().int(),
  root: hash,
  leafCount: z.number().int(),
  contractAddress: address,
  network: z.enum(ChainNetwork),
  chainTxHash: hash.nullable().meta({ description: 'Null when an interrupted attempt anchored it and only the chain shows the transaction' }),
  anchoredAt: z.iso.datetime(),
});

export const listAnchorBatchesQuerySchema = z.strictObject({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).default(0),
});

export const listAnchorBatchesResponseSchema = z.strictObject({
  items: z.array(anchorBatchSchema),
  total: z.number().int(),
  limit: z.number().int(),
  offset: z.number().int(),
});

// Everything needed to check one public activity-log entry against the chain without trusting Clarix:
//   publicDigest = keccak256(utf8(canonicalJson(record)))   (keys sorted at every depth, no whitespace)
//   leafHash     = keccak256(keccak256(publicDigest ‖ privateDigest))
//   then hash up the proof (each pair in ascending order) and compare with the root, or call
//   ClarixAnchor.verify(batchNumber, leafHash, proof) on Etherscan.
export const activityProofSchema = z.strictObject({
  leafFormat: z.literal(1),
  record: z.strictObject({
    v: z.literal(1),
    id: z.uuid(),
    action: z.string(),
    subjectType: z.string(),
    subjectId: z.uuid(),
    occurredAt: z.iso.datetime(),
    safeBefore: z.unknown(),
    safeAfter: z.unknown(),
  }),
  // The committed private part (who acted, any reason), as a digest only.
  privateDigest: hash.nullable(),
  leafHash: hash.nullable(),
  // Null until the entry's batch is anchored and confirmed.
  anchor: z
    .strictObject({ ...anchorBatchSchema.shape, leafIndex: z.number().int(), proof: z.array(hash) })
    .nullable(),
});

export type AnchorBatchDto = z.output<typeof anchorBatchSchema>;
export type ListAnchorBatchesQueryDto = z.output<typeof listAnchorBatchesQuerySchema>;
export type ListAnchorBatchesResponseDto = z.output<typeof listAnchorBatchesResponseSchema>;
export type ActivityProofDto = z.output<typeof activityProofSchema>;
