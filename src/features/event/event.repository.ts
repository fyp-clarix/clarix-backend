import { TransactionHost } from '@nestjs-cls/transactional';
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma';
import { Injectable } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client.js';
import {
  EventStatus,
  ParticipationRole,
  ParticipationStatus,
  type VerificationStatus,
} from '../../generated/prisma/enums.js';
import { PrismaService } from '../../prisma/prisma.service.js';

export const eventView = {
  id: true,
  title: true,
  description: true,
  status: true,
  coverKey: true,
  featuredAt: true,
  createdAt: true,
} satisfies Prisma.EventSelect;

export const participationView = {
  id: true,
  eventId: true,
  role: true,
  status: true,
  invitedAt: true,
  acceptedAt: true,
  organization: { select: { id: true, name: true, type: true, logoKey: true } },
} satisfies Prisma.EventParticipationSelect;

const contributionView = {
  id: true,
  contributedQuantity: true,
  remainingQuantity: true,
  createdAt: true,
  inventory: {
    select: {
      id: true,
      name: true,
      unit: true,
      imageKey: true,
      category: { select: { id: true, code: true, name: true } },
      // Where the stock is held: an organization's own site, a public place. Its point puts it on the allocation map.
      location: { select: { id: true, name: true, latitude: true, longitude: true } },
    },
  },
} satisfies Prisma.EventStockContributionSelect;

const eventDetailView = {
  ...eventView,
  participations: {
    // The lead first, then invitations in the order they were sent.
    orderBy: [{ role: 'asc' }, { invitedAt: 'asc' }, { id: 'asc' }],
    select: {
      ...participationView,
      // With its first site, so an organization that has declared no stock still has a place on the allocation map.
      organization: {
        select: {
          ...participationView.organization.select,
          sites: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], take: 1, select: { name: true, latitude: true, longitude: true } },
        },
      },
      acceptedLead: { select: { id: true, displayName: true, avatarKey: true } },
      stockContributions: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: contributionView },
    },
  },
} satisfies Prisma.EventSelect;

// The admin list also shows the waiting lead invitation; there is at most one (EventParticipation_one_pending_lead).
const eventListView = {
  ...eventView,
  participations: {
    where: { role: ParticipationRole.LEAD, status: ParticipationStatus.PENDING },
    take: 1,
    select: { organization: { select: { id: true, name: true } } },
  },
} satisfies Prisma.EventSelect;

export type EventView = Prisma.EventGetPayload<{ select: typeof eventView }>;
export type EventListView = Prisma.EventGetPayload<{ select: typeof eventListView }>;
export type ParticipationView = Prisma.EventParticipationGetPayload<{ select: typeof participationView }>;
export type ContributionView = Prisma.EventStockContributionGetPayload<{ select: typeof contributionView }>;
export type EventDetailView = Prisma.EventGetPayload<{ select: typeof eventDetailView }>;

// An invitation as the accept and decline steps need it: its role and its event's state.
export type InvitationView = ParticipationView & { event: { status: EventStatus } };

type Page = { limit: number; offset: number };
const OPEN = [ParticipationStatus.PENDING, ParticipationStatus.ACTIVE];

@Injectable()
export class EventRepository {
  constructor(private readonly txHost: TransactionHost<TransactionalAdapterPrisma<PrismaService>>) {}

  createEvent(data: { createdById: string; title: string; description: string | null }): Promise<EventView> {
    return this.txHost.tx.event.create({ data, select: eventView });
  }

  async findManyEvents(where: { status?: EventStatus; id?: string }, page: Page): Promise<{ items: EventListView[]; total: number }> {
    const [items, total] = await Promise.all([
      this.txHost.tx.event.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: page.limit,
        skip: page.offset,
        select: eventListView,
      }),
      this.txHost.tx.event.count({ where }),
    ]);
    return { items, total };
  }

  findEventById(id: string): Promise<EventView | null> {
    return this.txHost.tx.event.findUnique({ where: { id }, select: eventView });
  }

  // Serializes featuring within the transaction, so two admins can't both take the fifth slot.
  async lockFeatured(): Promise<void> {
    await this.txHost.tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('clarix:featured-events'))`;
  }

  countFeatured(): Promise<number> {
    return this.txHost.tx.event.count({ where: { featuredAt: { not: null } } });
  }

  setFeaturedAt(id: string, featuredAt: Date | null): Promise<EventView> {
    return this.txHost.tx.event.update({ where: { id }, data: { featuredAt }, select: eventView });
  }

  findEventDetail(id: string): Promise<EventDetailView | null> {
    return this.txHost.tx.event.findUnique({ where: { id }, select: eventDetailView });
  }

  // Conditional, so of two concurrent lead acceptances only one activates the event.
  async activateIfAwaitingLead(id: string): Promise<boolean> {
    const { count } = await this.txHost.tx.event.updateMany({
      where: { id, status: EventStatus.AWAITING_LEAD },
      data: { status: EventStatus.ACTIVE },
    });
    return count === 1;
  }

  findOrganizationStatus(id: string): Promise<{ verificationStatus: VerificationStatus } | null> {
    return this.txHost.tx.organization.findUnique({ where: { id }, select: { verificationStatus: true } });
  }

  // Can this organization see the event: invited to it (PENDING) or taking part (ACTIVE)?
  async hasOpenParticipation(eventId: string, organizationId: string): Promise<boolean> {
    const row = await this.txHost.tx.eventParticipation.findFirst({
      where: { eventId, organizationId, status: { in: OPEN } },
      select: { id: true },
    });
    return row !== null;
  }

  hasPendingLeadInvitation(eventId: string): Promise<{ id: string } | null> {
    return this.txHost.tx.eventParticipation.findFirst({
      where: { eventId, role: ParticipationRole.LEAD, status: ParticipationStatus.PENDING },
      select: { id: true },
    });
  }

  findActiveLead(eventId: string): Promise<{ organizationId: string; acceptedLeadId: string | null } | null> {
    return this.txHost.tx.eventParticipation.findFirst({
      where: { eventId, role: ParticipationRole.LEAD, status: ParticipationStatus.ACTIVE },
      select: { organizationId: true, acceptedLeadId: true },
    });
  }

  // Fails with P2002 on EventParticipation_one_open_per_org (already invited or taking part) or
  // EventParticipation_one_pending_lead (a lead invitation is already waiting).
  createInvitation(data: {
    eventId: string;
    organizationId: string;
    invitedById: string;
    role: ParticipationRole;
  }): Promise<ParticipationView> {
    return this.txHost.tx.eventParticipation.create({ data, select: participationView });
  }

  async findManyForOrganization(
    organizationId: string,
    statuses: ParticipationStatus[],
    page: Page,
  ): Promise<{ items: (ParticipationView & { event: { id: string; title: string; status: EventStatus; coverKey: string | null } })[]; total: number }> {
    const where = { organizationId, status: { in: statuses } } satisfies Prisma.EventParticipationWhereInput;
    const [items, total] = await Promise.all([
      this.txHost.tx.eventParticipation.findMany({
        where,
        orderBy: [{ invitedAt: 'desc' }, { id: 'desc' }],
        take: page.limit,
        skip: page.offset,
        select: { ...participationView, event: { select: { id: true, title: true, status: true, coverKey: true } } },
      }),
      this.txHost.tx.eventParticipation.count({ where }),
    ]);
    return { items, total };
  }

  // Scoped to the route's organization, so another organization's invitation is not found.
  findInvitation(id: string, organizationId: string): Promise<InvitationView | null> {
    return this.txHost.tx.eventParticipation.findFirst({
      where: { id, organizationId },
      select: { ...participationView, event: { select: { status: true } } },
    });
  }

  // PENDING → ACTIVE, conditional so a second acceptance of the same invitation changes nothing.
  // A lead acceptance can fail with P2002 on EventParticipation_one_active_lead.
  async acceptIfPending(id: string, data: { acceptedById: string; acceptedLeadId: string | null }): Promise<boolean> {
    const { count } = await this.txHost.tx.eventParticipation.updateMany({
      where: { id, status: ParticipationStatus.PENDING },
      data: { ...data, status: ParticipationStatus.ACTIVE, acceptedAt: new Date() },
    });
    return count === 1;
  }

  async declineIfPending(id: string): Promise<boolean> {
    const { count } = await this.txHost.tx.eventParticipation.updateMany({
      where: { id, status: ParticipationStatus.PENDING },
      data: { status: ParticipationStatus.DECLINED, endedAt: new Date() },
    });
    return count === 1;
  }

  findParticipation(id: string): Promise<ParticipationView> {
    return this.txHost.tx.eventParticipation.findUniqueOrThrow({ where: { id }, select: participationView });
  }

  // Declared stock starts with everything still unassigned. Decimals are passed as strings.
  createContribution(data: { participationId: string; inventoryId: string; quantity: string }): Promise<{ id: string }> {
    return this.txHost.tx.eventStockContribution.create({
      data: {
        participationId: data.participationId,
        inventoryId: data.inventoryId,
        contributedQuantity: data.quantity,
        remainingQuantity: data.quantity,
      },
      select: { id: true },
    });
  }
}
