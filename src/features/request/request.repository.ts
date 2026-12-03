import { TransactionHost } from '@nestjs-cls/transactional';
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma';
import { Injectable } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client.js';
import {
  type AidRequestStatus,
  CommitmentStatus,
  EventStatus,
  ItemType,
  ParticipationRole,
  ParticipationStatus,
  SettlementStatus,
} from '../../generated/prisma/enums.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { type ReceiptView, receiptView } from '../donation/donation.repository.js';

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

const locationView = { id: true, name: true, publicAddress: true, area: true, latitude: true, longitude: true } satisfies Prisma.LocationSelect;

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
  // Goods and services reserved by active commitments. Money is never committed.
  committed: Prisma.Decimal;
  // Donations still waiting for their receipt: not shown as progress, but they hold their share of what is left.
  pending: Prisma.Decimal;
  hasContribution: boolean;
  // Completed portions with their proof photos.
  completedPortions: number;
  photoCount: number;
  // Confirmed donations to a funds item, newest first.
  receipts: ReceiptView[];
};

type Page = { limit: number; offset: number };

/** The most appeals one list reads before sorting by funding; far above what the demo holds. */
const MAX_APPEALS = 500;

function appealSearch(q?: string): Prisma.AidRequestWhereInput {
  if (!q) return {};
  return { OR: [{ title: { contains: q, mode: 'insensitive' } }, { requestingOrganization: { name: { contains: q, mode: 'insensitive' } } }] };
}
const ZERO = new Prisma.Decimal(0);

// Events the public can see: any event that has its lead. One still awaiting its lead is not yet public.
const PUBLIC_EVENT = { status: { not: EventStatus.AWAITING_LEAD } } satisfies Prisma.EventWhereInput;

export type PublicEventFilter = { status?: EventStatus; categories?: string[]; q?: string };

const MAX_MAP_REQUESTS = 2000;

function publicEventWhere({ status, categories, q }: PublicEventFilter): Prisma.EventWhereInput {
  const and: Prisma.EventWhereInput[] = [PUBLIC_EVENT];
  if (status) and.push({ status });
  if (categories?.length) and.push({ requests: { some: { items: { some: { status: 'OPEN', category: { code: { in: categories } } } } } } });
  if (q) {
    and.push({
      OR: [
        { title: { contains: q, mode: 'insensitive' } },
        { participations: { some: { role: ParticipationRole.LEAD, status: ParticipationStatus.ACTIVE, organization: { name: { contains: q, mode: 'insensitive' } } } } },
      ],
    });
  }
  return { AND: and };
}

const publicEventSummaryView = {
  id: true,
  title: true,
  description: true,
  status: true,
  coverKey: true,
  featuredAt: true,
  createdAt: true,
  participations: {
    where: { role: ParticipationRole.LEAD, status: ParticipationStatus.ACTIVE },
    select: { organization: { select: { id: true, name: true, logoKey: true } } },
  },
  _count: { select: { requests: true } },
} satisfies Prisma.EventSelect;

const needsView = {
  eventId: true,
  status: true,
  location: { select: { id: true, area: true } },
  items: { select: { id: true, status: true, targetQuantity: true, category: { select: { code: true } } } },
} satisfies Prisma.AidRequestSelect;

export type PublicEventSummaryView = Prisma.EventGetPayload<{ select: typeof publicEventSummaryView }>;
export type NeedsView = Prisma.AidRequestGetPayload<{ select: typeof needsView }>;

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
    eventId: string | null;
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
   * confirmed (completed) and pending (held, never shown as committed) donations for funds, with the confirmed ones' receipts. Any commitment (even a cancelled one) or a pending or confirmed
   * donation counts as a contribution, which locks the item's terms.
   */
  async findProgress(itemIds: string[]): Promise<Map<string, ItemProgress>> {
    const progress = new Map<string, ItemProgress>(
      itemIds.map((id) => [id, { completed: ZERO, committed: ZERO, pending: ZERO, hasContribution: false, completedPortions: 0, photoCount: 0, receipts: [] }]),
    );
    if (itemIds.length === 0) return progress;

    const [commitments, donations, declarations, receipts] = await Promise.all([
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
      this.txHost.tx.completionDeclaration.findMany({
        where: { commitment: { itemId: { in: itemIds }, status: CommitmentStatus.COMPLETED } },
        select: { commitment: { select: { itemId: true } }, _count: { select: { proofs: true } } },
      }),
      this.txHost.tx.donation.findMany({
        where: { itemId: { in: itemIds }, status: SettlementStatus.CONFIRMED },
        orderBy: [{ confirmedAt: 'desc' }, { id: 'desc' }],
        select: receiptView,
      }),
    ]);

    for (const row of commitments) {
      const item = progress.get(row.itemId)!;
      item.hasContribution = true;
      const accepted = row._sum.acceptedQuantity ?? ZERO;
      if (row.status === CommitmentStatus.COMPLETED) item.completed = item.completed.plus(accepted);
      if (row.status === CommitmentStatus.ACTIVE) item.committed = item.committed.plus(accepted.minus(row._sum.cancelledQuantity ?? ZERO));
    }
    for (const row of declarations) {
      const item = progress.get(row.commitment.itemId)!;
      item.completedPortions += 1;
      item.photoCount += row._count.proofs;
    }
    for (const row of donations) {
      const item = progress.get(row.itemId)!;
      item.hasContribution = true;
      if (row.status === SettlementStatus.CONFIRMED) item.completed = item.completed.plus(row._sum.tokenAmount ?? ZERO);
      // A pending donation holds its share of what is left until its receipt settles it; money is never a commitment.
      if (row.status === SettlementStatus.PENDING) item.pending = item.pending.plus(row._sum.tokenAmount ?? ZERO);
    }
    for (const row of receipts) progress.get(row.itemId)!.receipts.push(row);
    return progress;
  }

  // ── Public view ──

  async findManyPublicEvents(filter: PublicEventFilter, page: Page) {
    const where = publicEventWhere(filter);
    const [items, total] = await Promise.all([
      this.txHost.tx.event.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: page.limit, skip: page.offset, select: publicEventSummaryView }),
      this.txHost.tx.event.count({ where }),
    ]);
    return { items, total };
  }

  // The same filter without its status, grouped by status: the numbers on the status tabs.
  async countPublicEventsByStatus(filter: PublicEventFilter): Promise<Map<EventStatus, number>> {
    const rows = await this.txHost.tx.event.groupBy({ by: ['status'], where: publicEventWhere({ ...filter, status: undefined }), _count: { _all: true } });
    return new Map(rows.map((row) => [row.status, row._count._all]));
  }

  // Featured events that are still public and not closed, the most recently featured first.
  findFeaturedPublicEvents(limit: number) {
    return this.txHost.tx.event.findMany({
      where: { featuredAt: { not: null }, status: { notIn: [EventStatus.AWAITING_LEAD, EventStatus.CLOSED] } },
      orderBy: [{ featuredAt: 'desc' }, { id: 'desc' }],
      take: limit,
      select: publicEventSummaryView,
    });
  }

  findNewestActiveEvents(limit: number) {
    return this.txHost.tx.event.findMany({ where: { status: EventStatus.ACTIVE }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: limit, select: publicEventSummaryView });
  }

  // Every request of these events with its place and items: enough to summarise what each event still needs.
  findEventNeeds(eventIds: string[]) {
    if (eventIds.length === 0) return Promise.resolve([]);
    return this.txHost.tx.aidRequest.findMany({ where: { eventId: { in: eventIds } }, select: needsView });
  }

  // Requests of active events with their places, for the home map. Capped: the map is a glance, not a list.
  findActiveEventRequests() {
    return this.txHost.tx.aidRequest.findMany({
      where: { event: { status: EventStatus.ACTIVE } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: MAX_MAP_REQUESTS,
      select: { ...needsView, event: { select: { id: true, title: true } }, location: { select: { id: true, name: true, area: true, latitude: true, longitude: true } } },
    });
  }

  // ── Appeals: funds-only requests without an event (2026-12-01) ──

  /** Every appeal matching the search, newest first; sorting by funding happens on the caller, so the list is capped. */
  findAppeals(filter: { status?: AidRequestStatus; q?: string }): Promise<PublicRequestView[]> {
    return this.txHost.tx.aidRequest.findMany({
      where: { eventId: null, status: filter.status, ...appealSearch(filter.q) },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: MAX_APPEALS,
      select: publicRequestView,
    });
  }

  async countAppealsByStatus(q?: string): Promise<Map<AidRequestStatus, number>> {
    const rows = await this.txHost.tx.aidRequest.groupBy({ by: ['status'], where: { eventId: null, ...appealSearch(q) }, _count: { _all: true } });
    return new Map(rows.map((row) => [row.status, row._count._all]));
  }

  findAppeal(id: string): Promise<PublicRequestView | null> {
    return this.txHost.tx.aidRequest.findFirst({ where: { id, eventId: null }, select: publicRequestView });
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
