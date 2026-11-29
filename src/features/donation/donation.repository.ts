import { TransactionHost } from '@nestjs-cls/transactional';
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma';
import { Injectable } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client.js';
import { AidRequestStatus, MembershipStatus, ParticipationRole, ParticipationStatus, RequestItemStatus, SettlementStatus } from '../../generated/prisma/enums.js';
import { PrismaService } from '../../prisma/prisma.service.js';

const ZERO = new Prisma.Decimal(0);
// Pending and confirmed donations both hold a share of the item's need; a failed one frees it.
const HOLDING: SettlementStatus[] = [SettlementStatus.PENDING, SettlementStatus.CONFIRMED];

export const donationView = {
  id: true,
  donorId: true,
  status: true,
  tokenAmount: true,
  createdAt: true,
  confirmedAt: true,
  transfer: { select: { id: true, chainTxHash: true, recipientWallet: { select: { network: true } } } },
  item: {
    select: {
      id: true,
      description: true,
      request: { select: { id: true, title: true, eventId: true } },
      fundsRecipientWallet: { select: { accountId: true, organization: { select: { id: true, name: true, logoKey: true } } } },
    },
  },
} satisfies Prisma.DonationSelect;

export type DonationView = Prisma.DonationGetPayload<{ select: typeof donationView }>;

// What a donation needs to know about the item before taking any money: its state, its recipient and who
// asked for it (a requester may not donate to their own request).
const itemForDonation = {
  id: true,
  type: true,
  status: true,
  targetQuantity: true,
  fundsRecipientWalletId: true,
  fundsRecipientWallet: { select: { id: true, address: true } },
  request: {
    select: {
      id: true,
      status: true,
      submittedById: true,
      requestingOrganizationId: true,
      event: { select: { id: true, status: true } },
    },
  },
} satisfies Prisma.RequestItemSelect;

export type ItemForDonation = Prisma.RequestItemGetPayload<{ select: typeof itemForDonation }>;

// A confirmed donation as a public receipt; the request feature reads these with an item's progress.
export const receiptView = {
  id: true,
  itemId: true,
  tokenAmount: true,
  confirmedAt: true,
  transfer: { select: { chainTxHash: true, recipientWallet: { select: { network: true } } } },
} satisfies Prisma.DonationSelect;

export type ReceiptView = Prisma.DonationGetPayload<{ select: typeof receiptView }>;

type Page = { limit: number; offset: number };

@Injectable()
export class DonationRepository {
  constructor(private readonly txHost: TransactionHost<TransactionalAdapterPrisma<PrismaService>>) {}

  // ── Before the money moves ──

  findItem(itemId: string): Promise<ItemForDonation | null> {
    return this.txHost.tx.requestItem.findUnique({ where: { id: itemId }, select: itemForDonation });
  }

  /** Serialises donations to one item, so two at once can't both fit into what it still needs. */
  async lockItem(itemId: string): Promise<void> {
    await this.txHost.tx.$queryRaw`SELECT "id" FROM "RequestItem" WHERE "id" = ${itemId}::uuid FOR UPDATE`;
  }

  /** Pending and confirmed donations to the item. Read after lockItem. */
  async heldForItem(itemId: string): Promise<Prisma.Decimal> {
    const sum = await this.txHost.tx.donation.aggregate({ where: { itemId, status: { in: HOLDING } }, _sum: { tokenAmount: true } });
    return sum._sum.tokenAmount ?? ZERO;
  }

  async findPersonalWallet(accountId: string): Promise<{ id: string; address: string } | null> {
    return this.txHost.tx.wallet.findUnique({ where: { accountId }, select: { id: true, address: true } });
  }

  /** Whether the account belongs to the organization (any role): such a member can't donate to its requests. */
  async isActiveMember(accountId: string, organizationId: string): Promise<boolean> {
    const count = await this.txHost.tx.organizationMembership.count({ where: { accountId, organizationId, status: MembershipStatus.ACTIVE } });
    return count > 0;
  }

  /** The donation and its token transfer, both PENDING and without a hash until the transfer is broadcast. */
  async createPending(input: { itemId: string; donorId: string; senderWalletId: string; recipientWalletId: string; tokenAmount: string }) {
    const transfer = await this.txHost.tx.tokenTransfer.create({
      data: { senderWalletId: input.senderWalletId, recipientWalletId: input.recipientWalletId, tokenAmount: input.tokenAmount },
      select: { id: true },
    });
    return this.txHost.tx.donation.create({
      data: { itemId: input.itemId, donorId: input.donorId, transferId: transfer.id, tokenAmount: input.tokenAmount },
      select: { id: true, transferId: true },
    });
  }

  // ── After the money moves ──

  async setTxHash(transferId: string, chainTxHash: string): Promise<void> {
    await this.txHost.tx.tokenTransfer.update({ where: { id: transferId }, data: { chainTxHash } });
  }

  /**
   * PENDING → CONFIRMED for the donation and its transfer, once: returns false when another path (the request
   * or the sweep) already settled it.
   */
  async confirm(donationId: string, transferId: string, at: Date): Promise<boolean> {
    const { count } = await this.txHost.tx.donation.updateMany({
      where: { id: donationId, status: SettlementStatus.PENDING },
      data: { status: SettlementStatus.CONFIRMED, confirmedAt: at },
    });
    if (count !== 1) return false;
    await this.txHost.tx.tokenTransfer.update({ where: { id: transferId }, data: { status: SettlementStatus.CONFIRMED, confirmedAt: at } });
    return true;
  }

  /** PENDING → FAILED for the donation and its transfer, once; the item's share is freed. */
  async fail(donationId: string, transferId: string): Promise<boolean> {
    const { count } = await this.txHost.tx.donation.updateMany({
      where: { id: donationId, status: SettlementStatus.PENDING },
      data: { status: SettlementStatus.FAILED },
    });
    if (count !== 1) return false;
    await this.txHost.tx.tokenTransfer.update({ where: { id: transferId }, data: { status: SettlementStatus.FAILED } });
    return true;
  }

  /**
   * A funds item becomes TARGET_MET once its confirmed donations reach the target, and its request once
   * every item has. Read after lockItem.
   */
  async markTargetMet(itemId: string): Promise<{ itemMet: boolean; requestMet: boolean }> {
    const item = await this.txHost.tx.requestItem.findUniqueOrThrow({ where: { id: itemId }, select: { targetQuantity: true, requestId: true, status: true } });
    const confirmed = await this.txHost.tx.donation.aggregate({ where: { itemId, status: SettlementStatus.CONFIRMED }, _sum: { tokenAmount: true } });
    const met = (confirmed._sum.tokenAmount ?? ZERO).greaterThanOrEqualTo(item.targetQuantity);
    if (!met || item.status !== RequestItemStatus.OPEN) return { itemMet: false, requestMet: false };

    await this.txHost.tx.requestItem.update({ where: { id: itemId }, data: { status: RequestItemStatus.TARGET_MET } });
    const stillOpen = await this.txHost.tx.requestItem.count({ where: { requestId: item.requestId, status: RequestItemStatus.OPEN } });
    if (stillOpen > 0) return { itemMet: true, requestMet: false };

    await this.txHost.tx.aidRequest.update({ where: { id: item.requestId }, data: { status: AidRequestStatus.TARGET_MET } });
    return { itemMet: true, requestMet: true };
  }

  /** What the recipient and the event lead are told about a confirmed donation: names and the amount, never the donor. */
  findForNotice(donationId: string) {
    return this.txHost.tx.donation.findUniqueOrThrow({
      where: { id: donationId },
      select: {
        tokenAmount: true,
        item: {
          select: {
            description: true,
            request: {
              select: {
                id: true,
                title: true,
                submittedById: true,
                requestingOrganizationId: true,
                event: { select: { participations: { where: { role: ParticipationRole.LEAD, status: ParticipationStatus.ACTIVE }, select: { organizationId: true }, take: 1 } } },
              },
            },
          },
        },
      },
    });
  }

  /** PENDING donations older than the cutoff, for the sweep: with a hash, ask for the receipt; without, it never left. */
  findStalePending(before: Date, limit = 50) {
    return this.txHost.tx.donation.findMany({
      where: { status: SettlementStatus.PENDING, createdAt: { lt: before } },
      orderBy: { createdAt: 'asc' },
      take: limit,
      select: { id: true, itemId: true, donorId: true, createdAt: true, transfer: { select: { id: true, chainTxHash: true } } },
    });
  }

  // ── Reads ──

  findDonation(id: string): Promise<DonationView | null> {
    return this.txHost.tx.donation.findUnique({ where: { id }, select: donationView });
  }

  async findManyForDonor(donorId: string, statuses: SettlementStatus[] | undefined, page: Page): Promise<{ items: DonationView[]; total: number }> {
    const where: Prisma.DonationWhereInput = { donorId, ...(statuses && { status: { in: statuses } }) };
    const [items, total] = await Promise.all([
      this.txHost.tx.donation.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: page.limit, skip: page.offset, select: donationView }),
      this.txHost.tx.donation.count({ where }),
    ]);
    return { items, total };
  }
}
