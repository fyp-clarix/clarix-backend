import { z } from 'zod';
import { ChainNetwork, SettlementStatus } from '../../../generated/prisma/enums.js';

const tokenAmount = z.string().meta({ example: '150' });
const txHash = z.string().regex(/^0x[0-9a-f]{64}$/);

// Who receives: a member is never named (2026-11-26); an organization is.
export const donationRecipientSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('MEMBER') }),
  z.strictObject({ type: z.literal('ORGANIZATION'), organization: z.strictObject({ id: z.uuid(), name: z.string(), logoUrl: z.string().nullable() }) }),
]);

// One donation, as its donor sees it. PENDING until the transfer's receipt arrives; only CONFIRMED counts
// toward the item's progress.
export const donationResponseSchema = z.strictObject({
  id: z.uuid(),
  status: z.enum(SettlementStatus),
  tokenAmount,
  network: z.enum(ChainNetwork),
  chainTxHash: txHash.nullable(),
  item: z.strictObject({
    id: z.uuid(),
    description: z.string(),
    request: z.strictObject({ id: z.uuid(), title: z.string(), eventId: z.uuid().nullable().meta({ description: 'null for an appeal' }) }),
  }),
  recipient: donationRecipientSchema,
  createdAt: z.iso.datetime(),
  confirmedAt: z.iso.datetime().nullable(),
});

export const listMyDonationsQuerySchema = z.strictObject({
  status: z.enum(SettlementStatus).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).default(0),
});

export const listMyDonationsResponseSchema = z.strictObject({
  items: z.array(donationResponseSchema),
  total: z.number().int(),
  limit: z.number().int(),
  offset: z.number().int(),
});

// A confirmed donation as anyone may see it on a funds item: amount, time and the transaction to check on
// Etherscan. No donor account data (2026-11-26); the sending address is public on-chain anyway.
export const donationReceiptSchema = z.strictObject({
  id: z.uuid(),
  tokenAmount,
  network: z.enum(ChainNetwork),
  chainTxHash: txHash,
  confirmedAt: z.iso.datetime(),
});

export type DonationResponseDto = z.output<typeof donationResponseSchema>;
export type ListMyDonationsQueryDto = z.output<typeof listMyDonationsQuerySchema>;
export type ListMyDonationsResponseDto = z.output<typeof listMyDonationsResponseSchema>;
export type DonationReceiptDto = z.output<typeof donationReceiptSchema>;
