import { z } from 'zod';

// Transak staging only (TRANSAK_ENV is locked to STAGING). Production hosts are never configured.
export const TRANSAK_STAGING = {
  gatewayUrl: 'https://api-gateway-stg.transak.com',
  partnerApiUrl: 'https://api-stg.transak.com',
} as const;

/** BUY is our on-ramp, SELL our off-ramp. */
export type TransakProduct = 'BUY' | 'SELL';

// What we ask a widget URL for. No email, name or account data is sent to Transak.
export type WidgetUrlRequest = {
  product: TransakProduct;
  /** Our ProviderOrder id; Transak echoes it back on the order, which is how the check finds it. */
  partnerOrderId: string;
  /** BUY: where Transak delivers the TRNSK. SELL: the custodied wallet we send it from. */
  walletAddress: string;
  fiatCurrency: string;
  /** BUY: what the user pays. */
  fiatAmount?: string;
  /** SELL: what the user sells. */
  cryptoAmount?: string;
  /** Transak requires the end user's IP on this call (x-user-ip). */
  userIp: string;
};

export const widgetResponseSchema = z.object({ data: z.object({ widgetUrl: z.url() }) });

// Transak's order as Get Order returns it, reduced to the fields we use. Amounts arrive as numbers or
// strings; they are kept as strings so no float rounding reaches our decimals.
const amount = z.union([z.number(), z.string()]).transform(String);
export const transakOrderSchema = z.object({
  id: z.string().min(1),
  partnerOrderId: z.string().nullish().transform((v) => v ?? null),
  isBuyOrSell: z.enum(['BUY', 'SELL']),
  status: z.string().min(1),
  fiatCurrency: z.string().nullish().transform((v) => v ?? null),
  fiatAmount: amount.nullish().transform((v) => v ?? null),
  cryptoAmount: amount.nullish().transform((v) => v ?? null),
  /** BUY: the receiving wallet. SELL: where we send the TRNSK (to be confirmed in staging). */
  walletAddress: z.string().nullish().transform((v) => v ?? null),
  /** BUY: Transak's delivery transaction, verified on-chain before we confirm. */
  transactionHash: z.string().nullish().transform((v) => v ?? null),
});
export type TransakOrder = z.infer<typeof transakOrderSchema>;

// Every order status Transak documents, for Get Orders, which otherwise returns COMPLETED orders only.
export const TRANSAK_ORDER_STATUSES = [
  'AWAITING_PAYMENT_FROM_USER',
  'PAYMENT_DONE_MARKED_BY_USER',
  'PROCESSING',
  'PENDING_DELIVERY_FROM_TRANSAK',
  'ON_HOLD_PENDING_DELIVERY_FROM_TRANSAK',
  'COMPLETED',
  'CANCELLED',
  'FAILED',
  'REFUNDED',
  'EXPIRED',
];

export interface TransakClient {
  /** A single-use widget link, valid for 5 minutes. Create it when the user clicks, never store it. */
  createWidgetUrl(request: WidgetUrlRequest): Promise<string>;
  /** Transak's current view of an order, by Transak's order id. */
  getOrder(transakOrderId: string): Promise<TransakOrder>;
  /** Transak's order for one of ours, by our partnerOrderId; null until the user submits it in the widget. */
  findOrder(partnerOrderId: string, product: TransakProduct, since: Date): Promise<TransakOrder | null>;
}

export const TRANSAK_CLIENT = Symbol('TRANSAK_CLIENT');
