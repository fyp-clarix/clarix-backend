import { ProviderOrderPurpose, ProviderOrderStatus } from '../../generated/prisma/enums.js';
import type { ProviderOrderDto, WalletResponseDto, WalletTransferDto } from './dto/wallet-response.dto.js';
import type { ProviderOrderView, TransferView, WalletView } from './wallet.repository.js';

// Stored decimals carry trailing zeros ("150.000000000000000000"); responses don't.
const trim = (amount: { toFixed(): string }) => {
  const fixed = amount.toFixed();
  return fixed.includes('.') ? fixed.replace(/\.?0+$/, '') : fixed;
};

export function toWalletTransfer(walletId: string, transfer: TransferView): WalletTransferDto {
  const outgoing = transfer.senderWalletId === walletId;
  const item = transfer.donation?.item;
  return {
    id: transfer.id,
    direction: outgoing ? 'OUT' : 'IN',
    counterpartyAddress: outgoing ? transfer.recipientWallet.address : transfer.senderWallet.address,
    tokenAmount: trim(transfer.tokenAmount),
    status: transfer.status,
    chainTxHash: transfer.chainTxHash,
    donation: item ? { itemId: item.id, itemDescription: item.description, requestId: item.request.id, requestTitle: item.request.title } : null,
    createdAt: transfer.createdAt.toISOString(),
    confirmedAt: transfer.confirmedAt?.toISOString() ?? null,
  };
}

/**
 * Whether "send TRNSK to Transak" would be accepted now: the same conditions as the deposit claim in
 * ProviderOrderRepository.claimDeposit (a pending off-ramp with a deposit address and an amount, no deposit
 * started or sent). A convenience for the page; the claim still decides.
 */
export const isDepositReady = (order: ProviderOrderView) =>
  order.purpose === ProviderOrderPurpose.OFF_RAMP &&
  order.status === ProviderOrderStatus.PENDING &&
  order.depositAddress !== null &&
  order.tokenAmount !== null &&
  order.depositStartedAt === null &&
  order.depositTxHash === null;

export function toProviderOrder(order: ProviderOrderView): ProviderOrderDto {
  return {
    id: order.id,
    purpose: order.purpose,
    mode: order.mode,
    status: order.status,
    providerStatus: order.providerStatus,
    fiatAmount: order.fiatAmount?.toFixed(2) ?? null,
    fiatCurrency: order.fiatCurrency,
    tokenAmount: order.tokenAmount ? trim(order.tokenAmount) : null,
    depositTxHash: order.depositTxHash,
    deliveryTxHash: order.deliveryTxHash,
    depositReady: isDepositReady(order),
    createdAt: order.createdAt.toISOString(),
  };
}

export function toWalletResponse(
  wallet: WalletView,
  balances: WalletResponseDto['balances'],
  history: { transfers: TransferView[]; providerOrders: ProviderOrderView[] },
): WalletResponseDto {
  return {
    id: wallet.id,
    owner: wallet.organizationId ? { type: 'ORGANIZATION', organizationId: wallet.organizationId } : { type: 'ACCOUNT' },
    address: wallet.address,
    network: wallet.network,
    balances,
    transfers: history.transfers.map((transfer) => toWalletTransfer(wallet.id, transfer)),
    providerOrders: history.providerOrders.map(toProviderOrder),
    createdAt: wallet.createdAt.toISOString(),
  };
}
