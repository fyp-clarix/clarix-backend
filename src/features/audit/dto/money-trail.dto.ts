import { z } from 'zod';
import { ChainNetwork, ProviderOrderStatus } from '../../../generated/prisma/enums.js';

const hash = z.string().regex(/^0x[0-9a-f]{64}$/);
const tokenAmount = z.string().meta({ example: '150' });

// Who received or cashed out: a member is never named (2026-11-26); an organization is.
const partySchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('MEMBER') }),
  z.strictObject({ type: z.literal('ORGANIZATION'), organization: z.strictObject({ id: z.uuid(), name: z.string(), logoUrl: z.string().nullable() }) }),
]);

// A confirmed donation: TRNSK from a donor's wallet to the funds item's recipient. Nothing about the donor.
export const moneyTrailDonationSchema = z.strictObject({
  kind: z.literal('DONATION'),
  id: z.uuid(),
  at: z.iso.datetime(),
  tokenAmount,
  network: z.enum(ChainNetwork),
  chainTxHash: hash,
  item: z.strictObject({ id: z.uuid(), description: z.string() }),
  request: z.strictObject({ id: z.uuid(), title: z.string() }),
  event: z.strictObject({ id: z.uuid(), title: z.string() }).nullable().meta({ description: 'null for an appeal' }),
  recipient: partySchema,
  // The donation's DONATION_CONFIRMED activity-log entry: its anchor proof is at /public/audit/activities/{id}.
  activityId: z.uuid().nullable(),
});

// A cash-out from a wallet that receives donations: its TRNSK deposit to Transak is on-chain; the fiat payout after
// it is only what Transak reports, simulated in staging.
export const moneyTrailCashOutSchema = z.strictObject({
  kind: z.literal('CASH_OUT'),
  id: z.uuid(),
  at: z.iso.datetime(),
  tokenAmount,
  network: z.enum(ChainNetwork),
  depositTxHash: hash,
  sender: partySchema,
  status: z.enum(ProviderOrderStatus),
  providerStatus: z.string().nullable(),
  // Null until Transak quotes the payout.
  fiatAmount: z.string().nullable(),
  fiatCurrency: z.string().length(3),
  payoutEvidence: z.literal('PROVIDER_REPORTED_SIMULATED'),
});

export const moneyTrailEntrySchema = z.discriminatedUnion('kind', [moneyTrailDonationSchema, moneyTrailCashOutSchema]);

export const listMoneyTrailQuerySchema = z.strictObject({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).max(5000).default(0),
});

export const listMoneyTrailResponseSchema = z.strictObject({
  items: z.array(moneyTrailEntrySchema),
  total: z.number().int(),
  limit: z.number().int(),
  offset: z.number().int(),
});

export type MoneyTrailEntryDto = z.output<typeof moneyTrailEntrySchema>;
export type ListMoneyTrailQueryDto = z.output<typeof listMoneyTrailQuerySchema>;
export type ListMoneyTrailResponseDto = z.output<typeof listMoneyTrailResponseSchema>;
