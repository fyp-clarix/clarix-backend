import { TransactionHost } from '@nestjs-cls/transactional';
import type { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma';
import { Injectable } from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client.js';
import { ProviderOrderPurpose, ProviderOrderStatus } from '../../generated/prisma/enums.js';
import type { PrismaService } from '../../prisma/prisma.service.js';

export const walletView = {
  id: true,
  accountId: true,
  organizationId: true,
  address: true,
  network: true,
  createdAt: true,
} satisfies Prisma.WalletSelect;

export type WalletView = Prisma.WalletGetPayload<{ select: typeof walletView }>;

const HISTORY_LIMIT = 20;

export const transferView = {
  id: true,
  senderWalletId: true,
  tokenAmount: true,
  status: true,
  chainTxHash: true,
  createdAt: true,
  confirmedAt: true,
  senderWallet: { select: { address: true } },
  recipientWallet: { select: { address: true } },
  donation: { select: { item: { select: { id: true, description: true, request: { select: { id: true, title: true } } } } } },
} satisfies Prisma.TokenTransferSelect;

export const providerOrderView = {
  id: true,
  purpose: true,
  mode: true,
  status: true,
  providerStatus: true,
  fiatAmount: true,
  fiatCurrency: true,
  tokenAmount: true,
  depositTxHash: true,
  deliveryTxHash: true,
  createdAt: true,
} satisfies Prisma.ProviderOrderSelect;

export type TransferView = Prisma.TokenTransferGetPayload<{ select: typeof transferView }>;
export type ProviderOrderView = Prisma.ProviderOrderGetPayload<{ select: typeof providerOrderView }>;

@Injectable()
export class WalletRepository {
  constructor(
    private readonly txHost: TransactionHost<
      TransactionalAdapterPrisma<PrismaService>
    >,
  ) {}

  create(data: Prisma.WalletCreateInput) {
    return this.txHost.tx.wallet.create({ data, select: walletView });
  }

  findById(id: string) {
    return this.txHost.tx.wallet.findUnique({
      where: { id },
      select: walletView,
    });
  }

  findByAccountId(accountId: string) {
    return this.txHost.tx.wallet.findUnique({
      where: { accountId },
      select: walletView,
    });
  }

  findByAddress(address: string) {
    return this.txHost.tx.wallet.findUnique({
      where: { address },
      select: walletView,
    });
  }

  // The only read of a wallet's encrypted key, for WalletService.sendFrom; walletView never includes it.
  findSigningKey(id: string) {
    return this.txHost.tx.wallet.findUnique({
      where: { id },
      select: { encryptedPrivateKey: true, keyVersion: true },
    });
  }

  findByOrganizationId(organizationId: string) {
    return this.txHost.tx.wallet.findUnique({
      where: { organizationId },
      select: walletView,
    });
  }

  /** The wallet's withdrawals still under way: confirmed by their owner, not yet paid out, failed or cancelled. */
  findPendingWithdrawals(walletId: string) {
    return this.txHost.tx.providerOrder.findMany({
      where: { walletId, purpose: ProviderOrderPurpose.OFF_RAMP, status: ProviderOrderStatus.PENDING, tokenAmount: { not: null } },
      select: { tokenAmount: true, depositTxHash: true },
    });
  }

  // The 20 most recent transfers and provider orders of one wallet, newest first.
  async findHistory(walletId: string) {
    const [transfers, providerOrders] = await Promise.all([
      this.txHost.tx.tokenTransfer.findMany({
        where: { OR: [{ senderWalletId: walletId }, { recipientWalletId: walletId }] },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: HISTORY_LIMIT,
        select: transferView,
      }),
      this.txHost.tx.providerOrder.findMany({
        // A top-up or withdrawal is a transaction only once it completed (2026-11-30): until then the page waits
        // on the order itself, and an abandoned or failed one is never shown.
        where: { walletId, status: ProviderOrderStatus.CONFIRMED },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: HISTORY_LIMIT,
        select: providerOrderView,
      }),
    ]);
    return { transfers, providerOrders };
  }
}
