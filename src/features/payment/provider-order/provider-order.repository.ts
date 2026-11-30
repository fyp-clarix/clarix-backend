import { TransactionHost } from '@nestjs-cls/transactional';
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma';
import { Injectable } from '@nestjs/common';
import { Prisma } from '../../../generated/prisma/client.js';
import {
  MembershipRole,
  MembershipStatus,
  ProviderMode,
  ProviderOrderPurpose,
  ProviderOrderStatus,
} from '../../../generated/prisma/enums.js';
import { PrismaService } from '../../../prisma/prisma.service.js';

// Orders that went through Transak staging. A labelled simulation (or seed data) has no Transak order to ask about.
export const TRANSAK_PROVIDER = 'TRANSAK';
const THROUGH_TRANSAK = { provider: TRANSAK_PROVIDER, mode: ProviderMode.SANDBOX } as const;

// Everything the order's lifecycle needs: its wallet (where tokens come from) and the
// provider's side. Responses use the wallet feature's providerOrderView, which omits the wallet.
export const providerOrderDetail = {
  id: true,
  accountId: true,
  purpose: true,
  mode: true,
  provider: true,
  externalOrderRef: true,
  status: true,
  providerStatus: true,
  fiatAmount: true,
  fiatCurrency: true,
  tokenAmount: true,
  depositAddress: true,
  depositTxHash: true,
  depositStartedAt: true,
  deliveryTxHash: true,
  createdAt: true,
  updatedAt: true,
  wallet: { select: { id: true, address: true, accountId: true, organizationId: true } },
} satisfies Prisma.ProviderOrderSelect;

export type ProviderOrderDetail = Prisma.ProviderOrderGetPayload<{ select: typeof providerOrderDetail }>;

export type OrderWallet = { id: string; address: string };

// What Transak last reported, kept beside our status. Undefined fields are left as they are.
export type ProviderReport = {
  providerStatus: string;
  fiatAmount?: string;
  tokenAmount?: string;
  depositAddress?: string;
};

@Injectable()
export class ProviderOrderRepository {
  constructor(private readonly txHost: TransactionHost<TransactionalAdapterPrisma<PrismaService>>) {}

  // ── Wallets and permissions ──

  findPersonalWallet(accountId: string): Promise<OrderWallet | null> {
    return this.txHost.tx.wallet.findUnique({ where: { accountId }, select: { id: true, address: true } });
  }

  findOrganizationWallet(organizationId: string): Promise<OrderWallet | null> {
    return this.txHost.tx.wallet.findUnique({ where: { organizationId }, select: { id: true, address: true } });
  }

  /** Whether the account is an active ORG_ADMIN or LEAD_COORDINATOR of the organization (2026-11-26). */
  async canManageOrganizationWallet(accountId: string, organizationId: string): Promise<boolean> {
    const count = await this.txHost.tx.organizationMembership.count({
      where: { accountId, organizationId, status: MembershipStatus.ACTIVE, role: { in: [MembershipRole.ORG_ADMIN, MembershipRole.LEAD_COORDINATOR] } },
    });
    return count > 0;
  }

  // ── Creating ──

  /** A PENDING order. Its id is the partnerOrderId handed to Transak. */
  create(input: {
    accountId: string;
    walletId: string;
    purpose: ProviderOrderPurpose;
    mode: ProviderMode;
    provider: string;
    fiatAmount?: string;
    fiatCurrency: string;
    tokenAmount?: string;
  }): Promise<ProviderOrderDetail> {
    return this.txHost.tx.providerOrder.create({ data: input, select: providerOrderDetail });
  }

  // ── Reads ──

  findById(id: string): Promise<ProviderOrderDetail | null> {
    return this.txHost.tx.providerOrder.findUnique({ where: { id }, select: providerOrderDetail });
  }

  findByExternalRef(externalOrderRef: string): Promise<ProviderOrderDetail | null> {
    return this.txHost.tx.providerOrder.findUnique({ where: { externalOrderRef }, select: providerOrderDetail });
  }

  /** Serialises work on one order (two checks, on two instances, may reach it together). */
  async lock(id: string): Promise<void> {
    await this.txHost.tx.$queryRaw`SELECT "id" FROM "ProviderOrder" WHERE "id" = ${id}::uuid FOR UPDATE`;
  }

  // ── Provider updates ──

  /**
   * Links our order to Transak's, once: false when it is already linked (to this or another Transak order).
   * Transak's id is unique across orders, so one Transak order can never settle two of ours.
   */
  async link(id: string, externalOrderRef: string): Promise<boolean> {
    const { count } = await this.txHost.tx.providerOrder.updateMany({
      where: { id, externalOrderRef: null },
      data: { externalOrderRef },
    });
    return count === 1;
  }

  /** Records what Transak reported while the order is still ours to change (PENDING). */
  async recordReport(id: string, report: ProviderReport): Promise<boolean> {
    const { count } = await this.txHost.tx.providerOrder.updateMany({
      where: { id, status: ProviderOrderStatus.PENDING },
      data: {
        providerStatus: report.providerStatus,
        ...(report.fiatAmount !== undefined && { fiatAmount: report.fiatAmount }),
        ...(report.tokenAmount !== undefined && { tokenAmount: report.tokenAmount }),
        // Stored lower-case, as the deposit check constraint requires.
        ...(report.depositAddress !== undefined && { depositAddress: report.depositAddress.toLowerCase() }),
      },
    });
    return count === 1;
  }

  /**
   * PENDING → CONFIRMED, FAILED or CANCELLED, once: false when another path already settled it. A confirmed
   * on-ramp also keeps its verified delivery transaction.
   */
  async settle(id: string, status: Exclude<ProviderOrderStatus, 'PENDING'>, tokenAmount?: string, deliveryTxHash?: string): Promise<boolean> {
    const { count } = await this.txHost.tx.providerOrder.updateMany({
      where: { id, status: ProviderOrderStatus.PENDING },
      data: {
        status,
        ...(tokenAmount !== undefined && { tokenAmount }),
        ...(deliveryTxHash !== undefined && { deliveryTxHash: deliveryTxHash.toLowerCase() }),
      },
    });
    return count === 1;
  }

  // ── Off-ramp deposit ──

  /**
   * Claims the deposit before the transfer is signed, once per order: false when the order is not a PENDING
   * off-ramp with a deposit address, or a deposit was already started. Commit the claim before signing.
   */
  async claimDeposit(id: string, at: Date): Promise<boolean> {
    const { count } = await this.txHost.tx.providerOrder.updateMany({
      where: {
        id,
        purpose: ProviderOrderPurpose.OFF_RAMP,
        status: ProviderOrderStatus.PENDING,
        depositAddress: { not: null },
        depositStartedAt: null,
        depositTxHash: null,
      },
      data: { depositStartedAt: at },
    });
    return count === 1;
  }

  /** Gives the claim back when signing failed before anything was broadcast. */
  async releaseDeposit(id: string): Promise<void> {
    await this.txHost.tx.providerOrder.updateMany({ where: { id, depositTxHash: null }, data: { depositStartedAt: null } });
  }

  /** Records the broadcast deposit transfer, once: false when the claim is missing or a hash is already set. */
  async setDeposit(id: string, depositTxHash: string): Promise<boolean> {
    const { count } = await this.txHost.tx.providerOrder.updateMany({
      where: { id, depositStartedAt: { not: null }, depositTxHash: null },
      data: { depositTxHash: depositTxHash.toLowerCase() },
    });
    return count === 1;
  }

  // ── Status checks ──

  /** PENDING Transak orders that Transak knows about, oldest check first, for the sweep to ask Transak again. */
  findPendingLinked(limit = 50) {
    return this.txHost.tx.providerOrder.findMany({
      where: { ...THROUGH_TRANSAK, status: ProviderOrderStatus.PENDING, externalOrderRef: { not: null } },
      orderBy: { updatedAt: 'asc' },
      take: limit,
      select: { id: true, externalOrderRef: true },
    });
  }

  /**
   * PENDING Transak orders not yet linked to Transak's order, oldest first: created after the cutoff, to look up;
   * before it, abandoned in the widget.
   */
  findUnlinked(created: { createdAfter: Date } | { createdBefore: Date }, limit = 50) {
    return this.txHost.tx.providerOrder.findMany({
      where: {
        ...THROUGH_TRANSAK,
        status: ProviderOrderStatus.PENDING,
        externalOrderRef: null,
        createdAt: 'createdAfter' in created ? { gte: created.createdAfter } : { lt: created.createdBefore },
      },
      orderBy: { createdAt: 'asc' },
      take: limit,
      select: { id: true, accountId: true, purpose: true, createdAt: true },
    });
  }
}
