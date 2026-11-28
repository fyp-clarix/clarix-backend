import { z } from 'zod';
import { ProviderOrderPurpose, ProviderOrderStatus } from '../../../generated/prisma/enums.js';

// Activity-log actions written by the payment feature (S6). Registered in activity-log.types.ts.
// Keep this file free of Nest imports: it may import only zod, Prisma enums and common schemas.
// Order ids, statuses and amounts only: no wallet or deposit addresses, bank details or Transak data.

const base = {
  actorId: z.uuid(),
  subjectType: z.literal('ProviderOrder'),
  subjectId: z.uuid(),
  correlationId: z.uuid().optional(),
};
const amount = z.string().regex(/^\d+(\.\d+)?$/);
const txHash = z.string().regex(/^0x[0-9a-f]{64}$/);

export const providerOrderActivityLogActions = {
  PROVIDER_ORDER_CREATED: z.strictObject({
    ...base,
    action: z.literal('PROVIDER_ORDER_CREATED'),
    safeAfter: z.strictObject({
      purpose: z.enum(ProviderOrderPurpose),
      status: z.literal('PENDING'),
      fiatAmount: amount.nullable(),
      fiatCurrency: z.string().length(3),
      tokenAmount: amount.nullable(),
    }),
  }),
  // Our status leaving PENDING; providerStatus is Transak's, null when Transak never had the order.
  PROVIDER_ORDER_UPDATED: z.strictObject({
    ...base,
    action: z.literal('PROVIDER_ORDER_UPDATED'),
    safeBefore: z.strictObject({ status: z.literal('PENDING') }),
    safeAfter: z.strictObject({
      status: z.enum(ProviderOrderStatus).exclude(['PENDING']),
      providerStatus: z.string().nullable(),
      tokenAmount: amount.nullable(),
    }),
  }),
  // The off-ramp's TRNSK sent to Transak's deposit address (the address itself is not logged).
  OFF_RAMP_DEPOSIT_SENT: z.strictObject({
    ...base,
    action: z.literal('OFF_RAMP_DEPOSIT_SENT'),
    safeAfter: z.strictObject({ tokenAmount: amount, depositTxHash: txHash }),
  }),
};
