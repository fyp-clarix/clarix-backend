import { TransactionHost } from '@nestjs-cls/transactional';
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma';
import { Injectable } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client.js';
import {
  CommitmentStatus,
  EventStatus,
  ItemType,
  ParticipationRole,
  ParticipationStatus,
  SettlementStatus,
} from '../../generated/prisma/enums.js';
import { PrismaService } from '../../prisma/prisma.service.js';

const itemView = {
  id: true,
  type: true,
  description: true,
  targetQuantity: true,
  unit: true,
  status: true,
  fundsRecipientWalletId: true,
  category: { select: { id: true, code: true, name: true } },
} satisfies Prisma.RequestItemSelect;

const locationView = { id: true, name: true, publicAddress: true, latitude: true, longitude: true } satisfies Prisma.LocationSelect;

export const requestView = {
  id: true,
  title: true,
  description: true,
  status: true,
  createdAt: true,
  updatedAt: true,
  submittedById: true,
  requestingOrganizationId: true,
  event: { select: { id: true, title: true, status: true } },
  location: { select: locationView },
  requestingOrganization: { select: { id: true, name: true, logoKey: true } },
  submittedBy: { select: { id: true, displayName: true, avatarKey: true } },
  items: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: itemView },
} satisfies Prisma.AidRequestSelect;

// The signed-out view selects no account, email or wallet.
const publicRequestView = {
  id: true,
  title: true,
  description: true,
  status: true,
  createdAt: true,
  location: { select: locationView },
  requestingOrganization: { select: { id: true, name: true, logoKey: true } },
  items: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: { ...itemView, fundsRecipientWalletId: false } },
} satisfies Prisma.AidRequestSelect;

export type RequestView = Prisma.AidRequestGetPayload<{ select: typeof requestView }>;
export type ItemView = Prisma.RequestItemGetPayload<{ select: typeof itemView }>;
export type PublicRequestView = Prisma.AidRequestGetPayload<{ select: typeof publicRequestView }>;

export type ItemProgress = {
  completed: Prisma.Decimal;
  committed: Prisma.Decimal;
  hasContribution: boolean;
};

type Page = { limit: number; offset: number };
const ZERO = new Prisma.Decimal(0);

// Events the public can see: any event that has its lead. One still awaiting its lead is not yet public.
const PUBLIC_EVENT = { status: { not: EventStatus.AWAITING_LEAD } } satisfies Prisma.EventWhereInput;

@Injectable()
export class RequestRepository {
  constructor(private readonly txHost: TransactionHost<TransactionalAdapterPrisma<PrismaService>>) {}

  // ── Lookups the rules need ──

  findEventStatus(id: string): Promise<{ status: EventStatus } | null> {
    return this.txHost.tx.event.findUnique({ where: { id }, select: { status: true } });
  }

  async hasActiveParticipation(eventId: string, organizationId: string): Promise<boolean> {
    const row = await this.txHost.tx.eventParticipation.findFirst({
      where: { eventId, organizationId, status: ParticipationStatus.ACTIVE },
      select: { id: true },
    });
    return row !== null;
  }

  async findPersonalWalletId(accountId: string): Promise<string | null> {
    return (await this.txHost.tx.wallet.findUnique({ where: { accountId }, select: { id: true } }))?.id ?? null;
  }

  async findOrganizationWalletId(organizationId: string): Promise<string | null> {
    return (await this.txHost.tx.wallet.findUnique({ where: { organizationId }, select: { id: true } }))?.id ?? null;
  }

  // ── Requests ──

  createRequest(data: {
    eventId: string;
    submittedById: string;
    requestingOrganizationId: string | null;
    locationId: string;
    title: string;
    description: string;
    items: { categoryId: string; type: ItemType; description: string; targetQuantity: string; unit: string; fundsRecipientWalletId: string | null }[];
  }): Promise<RequestView> {
    const { items, ...request } = data;
    return this.txHost.tx.aidRequest.create({ data: { ...request, items: { create: items } }, select: requestView });
  }

  findRequest(id: string): Promise<RequestView | null> {
    return this.txHost.tx.aidRequest.findUnique({ where: { id }, select: requestView });
  }

  updateRequest(id: string, data: { title?: string; description?: string; locationId?: string }): Promise<RequestView> {
    return this.txHost.tx.aidRequest.update({ where: { id }, data, select: requestView });
  }

  async findManyRequests(where: Prisma.AidRequestWhereInput, page: Page): Promise<{ items: RequestView[]; total: number }> {
    const [items, total] = await Promise.all([
      this.txHost.tx.aidRequest.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: page.limit,
        skip: page.offset,
        select: requestView,
      }),
      this.txHost.tx.aidRequest.count({ where }),
    ]);
    return { items, total };
  }

  // ── Items ──

  // Serializes an edit with any later contribution (S4 commits lock the same row), so the
  // "has a contribution" check stays true for the rest of the transaction.
  async lockItem(id: string): Promise<void> {
    await this.txHost.tx.$queryRaw`SELECT "id" FROM "RequestItem" WHERE "id" = ${id}::uuid FOR UPDATE`;
  }

  createItem(data: {
    requestId: string;
    categoryId: string;
    type: ItemType;
    description: string;
    targetQuantity: string;
    unit: string;
    fundsRecipientWalletId: string | null;
  }): Promise<ItemView> {
    return this.txHost.tx.requestItem.create({ data, select: itemView });
  }

  updateItem(
    id: string,
    data: { categoryId?: string; type?: ItemType; unit?: string; description?: string; targetQuantity?: string; fundsRecipientWalletId?: string | null },
  ): Promise<ItemView> {
    return this.txHost.tx.requestItem.update({ where: { id }, data, select: itemView });
  }

  /**
   * Progress per item: completed and active committed goods/service quantities from commitments, and
   * confirmed donations for funds. Any commitment (even a cancelled one) or a pending or confirmed
   * donation counts as a contribution, which locks the item's terms.
   */
  async findProgress(itemIds: string[]): Promise<Map<string, ItemProgress>> {
    const progress = new Map<string, ItemProgress>(itemIds.map((id) => [id, { completed: ZERO, committed: ZERO, hasContribution: false }]));
    if (itemIds.length === 0) return progress;

    const [commitments, donations] = await Promise.all([
      this.txHost.tx.commitment.groupBy({
        by: ['itemId', 'status'],
        where: { itemId: { in: itemIds } },
        _sum: { acceptedQuantity: true, cancelledQuantity: true },
      }),
      this.txHost.tx.donation.groupBy({
        by: ['itemId', 'status'],
        where: { itemId: { in: itemIds }, status: { in: [SettlementStatus.PENDING, SettlementStatus.CONFIRMED] } },
        _sum: { tokenAmount: true },
      }),
    ]);

    for (const row of commitments) {
      const item = progress.get(row.itemId)!;
      item.hasContribution = true;
      const accepted = row._sum.acceptedQuantity ?? ZERO;
      if (row.status === CommitmentStatus.COMPLETED) item.completed = item.completed.plus(accepted);
      if (row.status === CommitmentStatus.ACTIVE) item.committed = item.committed.plus(accepted.minus(row._sum.cancelledQuantity ?? ZERO));
    }
    for (const row of donations) {
      const item = progress.get(row.itemId)!;
      item.hasContribution = true;
      if (row.status === SettlementStatus.CONFIRMED) item.completed = item.completed.plus(row._sum.tokenAmount ?? ZERO);
    }
    return progress;
  }

  // ── Public view ──

  async findManyPublicEvents(page: Page) {
    const [items, total] = await Promise.all([
      this.txHost.tx.event.findMany({
        where: PUBLIC_EVENT,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: page.limit,
        skip: page.offset,
        select: {
          id: true,
          title: true,
          description: true,
          status: true,
          coverKey: true,
          createdAt: true,
          participations: {
            where: { role: ParticipationRole.LEAD, status: ParticipationStatus.ACTIVE },
            select: { organization: { select: { id: true, name: true, logoKey: true } } },
          },
          _count: { select: { requests: true } },
        },
      }),
      this.txHost.tx.event.count({ where: PUBLIC_EVENT }),
    ]);
    return { items, total };
  }

  findPublicEvent(id: string) {
    return this.txHost.tx.event.findFirst({
      where: { id, ...PUBLIC_EVENT },
      select: {
        id: true,
        title: true,
        description: true,
        status: true,
          coverKey: true,
        createdAt: true,
        // Only organizations taking part; invitations and declines are not public.
        participations: {
          where: { status: ParticipationStatus.ACTIVE },
          orderBy: [{ role: 'asc' }, { acceptedAt: 'asc' }, { id: 'asc' }],
          select: { role: true, organization: { select: { id: true, name: true, type: true, logoKey: true } } },
        },
        requests: { orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: publicRequestView },
      },
    });
  }
}
