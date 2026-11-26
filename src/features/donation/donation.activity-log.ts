import { z } from 'zod';
import { positiveQuantitySchema } from '../../common/schemas.js';

// Activity-log actions written by the donation feature (S6). Registered in activity-log.types.ts.
// Keep this file free of Nest imports: it may import only zod, Prisma enums and common schemas.
// Amounts and transaction hashes only: no addresses, keys or account data beyond the actor.

const base = {
  actorId: z.uuid(),
  subjectType: z.literal('Donation'),
  subjectId: z.uuid(),
  correlationId: z.uuid().optional(),
};
const txHash = z.string().regex(/^0x[0-9a-f]{64}$/);

export const donationActivityLogActions = {
  DONATION_CREATED: z.strictObject({
    ...base,
    action: z.literal('DONATION_CREATED'),
    safeAfter: z.strictObject({ itemId: z.uuid(), tokenAmount: positiveQuantitySchema, status: z.literal('PENDING') }),
  }),
  DONATION_CONFIRMED: z.strictObject({
    ...base,
    action: z.literal('DONATION_CONFIRMED'),
    safeBefore: z.strictObject({ status: z.literal('PENDING') }),
    safeAfter: z.strictObject({ status: z.literal('CONFIRMED'), chainTxHash: txHash, itemTargetMet: z.boolean(), requestTargetMet: z.boolean() }),
  }),
  // chainTxHash is null when the transfer was never broadcast.
  DONATION_FAILED: z.strictObject({
    ...base,
    action: z.literal('DONATION_FAILED'),
    safeBefore: z.strictObject({ status: z.literal('PENDING') }),
    safeAfter: z.strictObject({ status: z.literal('FAILED'), chainTxHash: txHash.nullable() }),
  }),
};
