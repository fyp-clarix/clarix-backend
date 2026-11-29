import { z } from 'zod';
import {
  ChainNetwork,
  ProviderMode,
  ProviderOrderPurpose,
  ProviderOrderStatus,
  SettlementStatus,
} from '../../../generated/prisma/enums.js';

// Exact decimal strings, without trailing zeros: TRNSK has 18 decimals, so not quantitySchema.
const tokenAmount = z.string().meta({ example: '150.5' });
const txHash = z.string().regex(/^0x[0-9a-f]{64}$/);

// One TRNSK transfer in or out of the wallet. The other side is shown by address only: it is public
// on-chain anyway, and no account data of a donor or recipient is exposed (2026-11-26).
export const walletTransferSchema = z.strictObject({
  id: z.uuid(),
  direction: z.enum(['IN', 'OUT']),
  counterpartyAddress: z.string(),
  tokenAmount,
  status: z.enum(SettlementStatus),
  chainTxHash: txHash.nullable(),
  // The funds item a donation went to, when the transfer settles one.
  donation: z
    .strictObject({ itemId: z.uuid(), itemDescription: z.string(), requestId: z.uuid(), requestTitle: z.string() })
    .nullable(),
  createdAt: z.iso.datetime(),
  confirmedAt: z.iso.datetime().nullable(),
});

// An on-ramp (buy TRNSK) or off-ramp (sell TRNSK for fiat) order. mode says whether Transak staging or the
// labelled simulation handled it; fiat moves through the provider, never through the wallet.
export const providerOrderSchema = z.strictObject({
  id: z.uuid(),
  purpose: z.enum(ProviderOrderPurpose),
  mode: z.enum(ProviderMode),
  status: z.enum(ProviderOrderStatus),
  providerStatus: z.string().nullable(),
  // Null on an off-ramp until Transak quotes the payout.
  fiatAmount: z.string().nullable().meta({ example: '700.00' }),
  fiatCurrency: z.string().length(3),
  tokenAmount: tokenAmount.nullable(),
  depositTxHash: txHash.nullable(),
  // On-ramp: the Sepolia transaction in which Transak delivered the TRNSK, once verified on-chain.
  deliveryTxHash: txHash.nullable(),
  depositReady: z.boolean().meta({
    description: 'An off-ramp whose TRNSK can be sent to Transak now: Transak has given its deposit address and nothing was sent yet',
  }),
  createdAt: z.iso.datetime(),
});

export const walletResponseSchema = z.strictObject({
  id: z.uuid(),
  owner: z.discriminatedUnion('type', [
    z.strictObject({ type: z.literal('ACCOUNT') }),
    z.strictObject({ type: z.literal('ORGANIZATION'), organizationId: z.uuid() }),
  ]),
  address: z.string(),
  network: z.enum(ChainNetwork),
  // Read from the chain now. eth pays gas; the platform tops it up before each send.
  balances: z.strictObject({ trnsk: tokenAmount, eth: tokenAmount }),
  // The 20 most recent of each, newest first.
  transfers: z.array(walletTransferSchema),
  providerOrders: z.array(providerOrderSchema),
  createdAt: z.iso.datetime(),
});

export type WalletTransferDto = z.output<typeof walletTransferSchema>;
export type ProviderOrderDto = z.output<typeof providerOrderSchema>;
export type WalletResponseDto = z.output<typeof walletResponseSchema>;
