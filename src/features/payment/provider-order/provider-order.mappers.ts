import { ProviderOrderStatus } from '../../../generated/prisma/enums.js';

// Transak's order status, as ours. Anything not final (AWAITING_PAYMENT_FROM_USER, PROCESSING,
// PENDING_DELIVERY_FROM_TRANSAK, ON_HOLD_...) leaves the order PENDING. REFUNDED is a failure: on an
// on-ramp the user was refunded, on an off-ramp the TRNSK came back because the payout could not be made.
export function toProviderOrderStatus(transakStatus: string): ProviderOrderStatus {
  switch (transakStatus) {
    case 'COMPLETED':
      return ProviderOrderStatus.CONFIRMED;
    case 'FAILED':
    case 'REFUNDED':
      return ProviderOrderStatus.FAILED;
    case 'CANCELLED':
    case 'EXPIRED':
      return ProviderOrderStatus.CANCELLED;
    default:
      return ProviderOrderStatus.PENDING;
  }
}
