import { TransactionHost } from '@nestjs-cls/transactional';
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma';
import { Injectable } from '@nestjs/common';
import { Prisma } from '../../../generated/prisma/client.js';
import {
  CommitmentStatus,
  EventAssignmentStatus,
  ParticipationRole,
  ParticipationStatus,
  type EventStatus,
} from '../../../generated/prisma/enums.js';
import { PrismaService } from '../../../prisma/prisma.service.js';

export const eventAssignmentView = {
  id: true,
  status: true,
  quantity: true,
  createdAt: true,
  ownerDecidedAt: true,
  commitment: { select: { mission: { select: { id: true, status: true } } } },
  item: {
    select: {
      id: true,
      description: true,
      unit: true,
      category: { select: { id: true, code: true, name: true } },
      request: {
        select: {
          id: true,
          title: true,
          eventId: true,
          event: { select: { id: true, title: true } },
        },
      },
    },
  },
  stockContribution: {
    select: {
      id: true,
      remainingQuantity: true,
      participation: {
        select: {
          organization: { select: { id: true, name: true, logoKey: true } },
        },
      },
      inventory: {
        select: { id: true, name: true, unit: true, imageKey: true },
      },
    },
  },
} satisfies Prisma.EventAssignmentSelect;

export type EventAssignmentView = Prisma.EventAssignmentGetPayload<{
  select: typeof eventAssignmentView;
}>;

// What a proposal is checked against: the stock's event, owner, category, unit and what is left.
export type ContributionForProposal = {
  id: string;
  remainingQuantity: Prisma.Decimal;
  status: string;
  eventId: string;
  participationStatus: ParticipationStatus;
  ownerOrganizationId: string;
  categoryId: string;
  unit: string;
};

// What a proposal is checked against on the item side.
export type ItemForProposal = {
  id: string;
  type: string;
  status: string;
  unit: string;
  categoryId: string;
  targetQuantity: Prisma.Decimal;
  eventId: string;
  requestStatus: string;
};

type Page = { limit: number; offset: number };

@Injectable()
export class EventAssignmentRepository {
  constructor(
    private readonly txHost: TransactionHost<
      TransactionalAdapterPrisma<PrismaService>
    >,
  ) {}

  // ── Lookups for the checks ──

  /** The event's status and its lead organization (null while it has none). */
  /** Whether the organization takes part in the event (an active participation, lead or not). */
  async takesPart(eventId: string, organizationId: string): Promise<boolean> {
    const found = await this.txHost.tx.eventParticipation.findFirst({
      where: { eventId, organizationId, status: ParticipationStatus.ACTIVE },
      select: { id: true },
    });
    return found !== null;
  }

  async findEventLead(eventId: string): Promise<{
    status: EventStatus;
    leadOrganizationId: string | null;
  } | null> {
    const event = await this.txHost.tx.event.findUnique({
      where: { id: eventId },
      select: {
        status: true,
        participations: {
          where: {
            role: ParticipationRole.LEAD,
            status: ParticipationStatus.ACTIVE,
          },
          select: { organizationId: true },
        },
      },
    });
    return (
      event && {
        status: event.status,
        leadOrganizationId: event.participations[0]?.organizationId ?? null,
      }
    );
  }

  async findContribution(id: string): Promise<ContributionForProposal | null> {
    const row = await this.txHost.tx.eventStockContribution.findUnique({
      where: { id },
      select: {
        id: true,
        remainingQuantity: true,
        status: true,
        participation: {
          select: { eventId: true, status: true, organizationId: true },
        },
        inventory: { select: { categoryId: true, unit: true } },
      },
    });
    return (
      row && {
        id: row.id,
        remainingQuantity: row.remainingQuantity,
        status: row.status,
        eventId: row.participation.eventId,
        participationStatus: row.participation.status,
        ownerOrganizationId: row.participation.organizationId,
        categoryId: row.inventory.categoryId,
        unit: row.inventory.unit,
      }
    );
  }

  async findItem(id: string): Promise<ItemForProposal | null> {
    const row = await this.txHost.tx.requestItem.findUnique({
      where: { id },
      select: {
        id: true,
        type: true,
        status: true,
        unit: true,
        categoryId: true,
        targetQuantity: true,
        request: { select: { eventId: true, status: true } },
      },
    });
    // An appeal's item has no event, so it can't be proposed: the same as a missing item.
    if (!row?.request.eventId) return null;
    return (
      row && {
        id: row.id,
        type: row.type,
        status: row.status,
        unit: row.unit,
        categoryId: row.categoryId,
        targetQuantity: row.targetQuantity,
        eventId: row.request.eventId,
        requestStatus: row.request.status,
      }
    );
  }

  // ── Locks: accept takes both, item first then stock, always in that order so two acceptances can't deadlock ──

  async lockItem(id: string): Promise<void> {
    await this.txHost.tx
      .$queryRaw`SELECT "id" FROM "RequestItem" WHERE "id" = ${id}::uuid FOR UPDATE`;
  }

  async lockContribution(id: string): Promise<void> {
    await this.txHost.tx
      .$queryRaw`SELECT "id" FROM "EventStockContribution" WHERE "id" = ${id}::uuid FOR UPDATE`;
  }

  /**
   * How much of the item is already taken: active commitments (reserved) plus completed ones. Read after
   * lockItem, so a concurrent acceptance can't slip in between the check and the commitment.
   */
  async reservedForItem(itemId: string): Promise<Prisma.Decimal> {
    const sum = await this.txHost.tx.commitment.aggregate({
      where: {
        itemId,
        status: { in: [CommitmentStatus.ACTIVE, CommitmentStatus.COMPLETED] },
      },
      _sum: { acceptedQuantity: true },
    });
    return sum._sum.acceptedQuantity ?? new Prisma.Decimal(0);
  }

  // ── Assignments ──

  createAssignment(data: {
    stockContributionId: string;
    itemId: string;
    proposedById: string;
    quantity: string;
  }): Promise<EventAssignmentView> {
    return this.txHost.tx.eventAssignment.create({
      data,
      select: eventAssignmentView,
    });
  }

  findAssignment(id: string): Promise<EventAssignmentView | null> {
    return this.txHost.tx.eventAssignment.findUnique({
      where: { id },
      select: eventAssignmentView,
    });
  }

  /** The raw fields accept needs, with the stock owner for the permission check. */
  async findAssignmentForDecision(id: string) {
    return this.txHost.tx.eventAssignment.findUnique({
      where: { id },
      select: {
        id: true,
        status: true,
        quantity: true,
        itemId: true,
        stockContributionId: true,
        stockContribution: {
          select: {
            participation: { select: { organizationId: true, eventId: true } },
          },
        },
      },
    });
  }

  async findManyForEvent(
    eventId: string,
    statuses: EventAssignmentStatus[],
    page: Page,
  ): Promise<{ items: EventAssignmentView[]; total: number }> {
    return this.findMany(
      { status: { in: statuses }, item: { request: { eventId } } },
      page,
    );
  }

  /** Proposals for the organization's own declared stock. */
  async findManyForOwner(
    organizationId: string,
    statuses: EventAssignmentStatus[],
    page: Page,
  ): Promise<{ items: EventAssignmentView[]; total: number }> {
    return this.findMany(
      {
        status: { in: statuses },
        stockContribution: { participation: { organizationId } },
      },
      page,
    );
  }

  // Conditional on PROPOSED, so a withdraw, reject or accept racing another changes nothing the second time.
  async withdrawIfProposed(id: string): Promise<boolean> {
    const { count } = await this.txHost.tx.eventAssignment.updateMany({
      where: { id, status: EventAssignmentStatus.PROPOSED },
      data: { status: EventAssignmentStatus.CANCELLED },
    });
    return count === 1;
  }

  async rejectIfProposed(id: string, deciderId: string): Promise<boolean> {
    const { count } = await this.txHost.tx.eventAssignment.updateMany({
      where: { id, status: EventAssignmentStatus.PROPOSED },
      data: {
        status: EventAssignmentStatus.OWNER_REJECTED,
        ownerDecidedById: deciderId,
        ownerDecidedAt: new Date(),
      },
    });
    return count === 1;
  }

  /**
   * The accept step, after the caller has locked the item and the stock and checked what is left:
   * one commitment and its mission, the stock taken out of the contribution, the assignment marked
   * accepted. Returns null (and changes nothing) if the assignment was already decided or the stock ran short.
   */
  async accept(input: {
    assignmentId: string;
    deciderId: string;
    itemId: string;
    stockContributionId: string;
    contributorOrganizationId: string;
    quantity: Prisma.Decimal;
  }): Promise<{ commitmentId: string; missionId: string } | null> {
    // Takes the stock only if enough is still there; with the row locked this can't oversell.
    const { count: taken } =
      await this.txHost.tx.eventStockContribution.updateMany({
        where: {
          id: input.stockContributionId,
          remainingQuantity: { gte: input.quantity },
        },
        data: { remainingQuantity: { decrement: input.quantity } },
      });
    if (taken !== 1) return null;

    const commitment = await this.txHost.tx.commitment.create({
      data: {
        itemId: input.itemId,
        contributorOrganizationId: input.contributorOrganizationId,
        acceptedQuantity: input.quantity,
      },
      select: { id: true },
    });
    const mission = await this.txHost.tx.mission.create({
      data: { commitmentId: commitment.id },
      select: { id: true },
    });

    const { count: decided } = await this.txHost.tx.eventAssignment.updateMany({
      where: { id: input.assignmentId, status: EventAssignmentStatus.PROPOSED },
      data: {
        status: EventAssignmentStatus.OWNER_ACCEPTED,
        commitmentId: commitment.id,
        ownerDecidedById: input.deciderId,
        ownerDecidedAt: new Date(),
      },
    });
    // Already decided by someone else: the caller throws, which rolls the commitment and stock change back.
    if (decided !== 1) return null;

    return { commitmentId: commitment.id, missionId: mission.id };
  }

  private async findMany(
    where: Prisma.EventAssignmentWhereInput,
    page: Page,
  ): Promise<{ items: EventAssignmentView[]; total: number }> {
    const [items, total] = await Promise.all([
      this.txHost.tx.eventAssignment.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: page.limit,
        skip: page.offset,
        select: eventAssignmentView,
      }),
      this.txHost.tx.eventAssignment.count({ where }),
    ]);
    return { items, total };
  }
}
