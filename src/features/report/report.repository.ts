import { TransactionHost } from '@nestjs-cls/transactional';
import type { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma';
import { Injectable } from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client.js';
import {
  DeliveryStatus,
  EventStatus,
  ParticipationRole,
  ParticipationStatus,
  SettlementStatus,
} from '../../generated/prisma/enums.js';
import type { PrismaService } from '../../prisma/prisma.service.js';

const category = { select: { code: true, name: true } } as const;
const organization = {
  select: { id: true, name: true, logoKey: true },
} as const;

const commitmentSelect = {
  id: true,
  status: true,
  acceptedQuantity: true,
  createdAt: true,
  completedAt: true,
  contributorOrganizationId: true,
  mission: {
    select: {
      status: true,
      volunteerAssignments: { select: { status: true, membershipId: true } },
    },
  },
  declaration: { select: { _count: { select: { proofs: true } } } },
} satisfies Prisma.CommitmentSelect;

// Everything an event's reports (R1, T1) are calculated from, in one read.
const eventDataSelect = {
  id: true,
  title: true,
  status: true,
  participations: {
    where: { status: ParticipationStatus.ACTIVE },
    orderBy: [{ role: 'asc' }, { acceptedAt: 'asc' }],
    select: {
      role: true,
      organization,
      stockContributions: {
        select: {
          contributedQuantity: true,
          remainingQuantity: true,
          inventory: { select: { unit: true, category } },
          assignments: {
            select: {
              status: true,
              quantity: true,
              commitment: { select: { status: true, acceptedQuantity: true } },
            },
          },
        },
      },
    },
  },
  requests: {
    select: {
      id: true,
      title: true,
      status: true,
      requestingOrganizationId: true,
      submittedById: true,
      location: { select: { name: true } },
      items: {
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        select: {
          id: true,
          description: true,
          type: true,
          unit: true,
          status: true,
          targetQuantity: true,
          createdAt: true,
          category,
          fundsRecipientWallet: { select: { organization } },
          commitments: { select: commitmentSelect },
          donations: {
            where: { status: SettlementStatus.CONFIRMED },
            select: { id: true, tokenAmount: true },
          },
        },
      },
    },
  },
} satisfies Prisma.EventSelect;

export type EventData = Prisma.EventGetPayload<{
  select: typeof eventDataSelect;
}>;

@Injectable()
export class ReportRepository {
  constructor(
    private readonly txHost: TransactionHost<
      TransactionalAdapterPrisma<PrismaService>
    >,
  ) {}

  private get db() {
    return this.txHost.tx;
  }

  findEventData(eventId: string): Promise<EventData | null> {
    return this.db.event.findUnique({
      where: { id: eventId },
      select: eventDataSelect,
    });
  }

  /** The event's public records (T1): the activity-log entries with public proofs, and how many are anchored. */
  async publicRecordsOf(
    subjectIds: string[],
  ): Promise<{ total: number; anchored: number }> {
    if (subjectIds.length === 0) return { total: 0, anchored: 0 };
    const where = {
      action: {
        in: ['ASSIGNMENT_ACCEPTED', 'MISSION_COMPLETED', 'DONATION_CONFIRMED'],
      },
      subjectId: { in: subjectIds },
    };
    const [total, anchored] = await Promise.all([
      this.db.activityLog.count({ where }),
      this.db.activityLog.count({
        where: {
          ...where,
          anchorLeaf: { batch: { status: DeliveryStatus.SUCCEEDED } },
        },
      }),
    ]);
    return { total, anchored };
  }

  async acceptedAssignmentIds(itemIds: string[]): Promise<string[]> {
    if (itemIds.length === 0) return [];
    const rows = await this.db.eventAssignment.findMany({
      where: { itemId: { in: itemIds }, status: 'OWNER_ACCEPTED' },
      select: { id: true },
    });
    return rows.map((r) => r.id);
  }

  latestAnchor() {
    return this.db.anchorBatch.findFirst({
      where: { status: DeliveryStatus.SUCCEEDED },
      orderBy: [{ anchoredAt: 'desc' }],
      select: { number: true, anchoredAt: true, chainTxHash: true },
    });
  }

  /** The lead organization of an event, or null while it has none. */
  async leadOf(eventId: string): Promise<string | null> {
    const lead = await this.db.eventParticipation.findFirst({
      where: {
        eventId,
        role: ParticipationRole.LEAD,
        status: ParticipationStatus.ACTIVE,
      },
      select: { organizationId: true },
    });
    return lead?.organizationId ?? null;
  }

  // ── R2 ──

  findContribution(organizationId: string) {
    return this.db.eventParticipation.findMany({
      where: { organizationId, status: ParticipationStatus.ACTIVE },
      orderBy: [{ acceptedAt: 'desc' }],
      select: {
        role: true,
        event: { select: { id: true, title: true, status: true } },
        stockContributions: {
          select: {
            contributedQuantity: true,
            remainingQuantity: true,
            inventory: { select: { unit: true, category } },
            assignments: {
              select: {
                status: true,
                quantity: true,
                commitment: {
                  select: {
                    status: true,
                    acceptedQuantity: true,
                    mission: { select: commitmentSelect.mission.select },
                  },
                },
              },
            },
          },
        },
      },
    });
  }

  // ── R3 ──

  findInventory(organizationId: string) {
    return this.db.organizationInventory.findMany({
      where: { organizationId },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      select: {
        id: true,
        name: true,
        unit: true,
        availableQuantity: true,
        lowStockThreshold: true,
        category,
        location: { select: { id: true, name: true } },
        stockContributions: {
          select: {
            contributedQuantity: true,
            remainingQuantity: true,
            assignments: {
              select: {
                commitment: {
                  select: { status: true, acceptedQuantity: true },
                },
              },
            },
          },
        },
      },
    });
  }

  // ── R4 ──

  findWallet(where: { accountId: string } | { organizationId: string }) {
    return this.db.wallet.findUnique({
      where,
      select: { id: true, address: true, network: true },
    });
  }

  findTransfers(walletId: string, take = 200) {
    return this.db.tokenTransfer.findMany({
      where: {
        OR: [{ senderWalletId: walletId }, { recipientWalletId: walletId }],
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take,
      select: {
        id: true,
        senderWalletId: true,
        tokenAmount: true,
        status: true,
        chainTxHash: true,
        createdAt: true,
        confirmedAt: true,
        donation: {
          select: {
            item: {
              select: {
                description: true,
                request: { select: { id: true, title: true } },
              },
            },
          },
        },
      },
    });
  }

  findProviderOrders(walletId: string, take = 200) {
    return this.db.providerOrder.findMany({
      // As the wallet page: an order only once it completed.
      where: { walletId, status: 'CONFIRMED' },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take,
      select: {
        id: true,
        purpose: true,
        status: true,
        tokenAmount: true,
        fiatAmount: true,
        fiatCurrency: true,
        depositTxHash: true,
        deliveryTxHash: true,
        createdAt: true,
      },
    });
  }

  // ── T2 ──

  findPublicOrganization(organizationId: string) {
    return this.db.organization.findFirst({
      where: { id: organizationId, verificationStatus: 'VERIFIED' },
      select: {
        id: true,
        name: true,
        type: true,
        logoKey: true,
        reviewedAt: true,
        wallet: { select: { id: true, address: true } },
      },
    });
  }

  findPublicParticipations(organizationId: string) {
    return this.db.eventParticipation.findMany({
      where: {
        organizationId,
        status: ParticipationStatus.ACTIVE,
        event: { status: { not: EventStatus.AWAITING_LEAD } },
      },
      orderBy: [{ acceptedAt: 'desc' }],
      select: {
        role: true,
        acceptedAt: true,
        event: { select: { id: true, title: true, status: true } },
        stockContributions: {
          select: {
            contributedQuantity: true,
            inventory: { select: { unit: true, category } },
            assignments: { select: { createdAt: true, ownerDecidedAt: true } },
          },
        },
      },
    });
  }

  findContributedCommitments(organizationId: string) {
    return this.db.commitment.findMany({
      where: { contributorOrganizationId: organizationId },
      select: {
        status: true,
        acceptedQuantity: true,
        completedAt: true,
        item: { select: { unit: true, category } },
      },
    });
  }

  async organizationFunds(walletId: string) {
    const [received, cashedOut, lastDonation] = await Promise.all([
      this.db.tokenTransfer.aggregate({
        where: {
          recipientWalletId: walletId,
          status: SettlementStatus.CONFIRMED,
          donation: { isNot: null },
        },
        _sum: { tokenAmount: true },
        _count: true,
      }),
      this.db.providerOrder.aggregate({
        where: { walletId, purpose: 'OFF_RAMP', depositTxHash: { not: null } },
        _sum: { tokenAmount: true },
      }),
      this.db.tokenTransfer.findFirst({
        where: {
          recipientWalletId: walletId,
          status: SettlementStatus.CONFIRMED,
        },
        orderBy: { confirmedAt: 'desc' },
        select: { confirmedAt: true },
      }),
    ]);
    return {
      received,
      cashedOut,
      lastDonationAt: lastDonation?.confirmedAt ?? null,
    };
  }

  // ── T3 ──

  countByAction() {
    return this.db.activityLog.groupBy({
      by: ['action'],
      _count: { _all: true },
      orderBy: { action: 'asc' },
    });
  }

  /** The ids of an organization's public records: assignments of its stock, its commitments, donations to its wallet. */
  async organizationSubjects(organizationId: string): Promise<string[]> {
    const [assignments, commitments, donations] = await Promise.all([
      this.db.eventAssignment.findMany({
        where: { stockContribution: { participation: { organizationId } } },
        select: { id: true },
      }),
      this.db.commitment.findMany({
        where: { contributorOrganizationId: organizationId },
        select: { id: true },
      }),
      this.db.donation.findMany({
        where: { item: { fundsRecipientWallet: { organizationId } } },
        select: { id: true },
      }),
    ]);
    return [...assignments, ...commitments, ...donations].map((r) => r.id);
  }

  /** Ids of the event's public records' subjects: its accepted proposals, completed commitments and donations. */
  async eventSubjects(eventId: string): Promise<string[]> {
    const inEvent = { item: { request: { eventId } } };
    const [assignments, commitments, donations] = await Promise.all([
      this.db.eventAssignment.findMany({ where: inEvent, select: { id: true } }),
      this.db.commitment.findMany({ where: inEvent, select: { id: true } }),
      this.db.donation.findMany({ where: inEvent, select: { id: true } }),
    ]);
    return [...assignments, ...commitments, ...donations].map((r) => r.id);
  }

  async publicEntries(
    actions: string[],
    page: { limit: number; offset: number },
    subjectIds?: string[],
  ) {
    const where = {
      action: { in: actions },
      ...(subjectIds ? { subjectId: { in: subjectIds } } : {}),
    };
    const [items, total] = await Promise.all([
      this.db.activityLog.findMany({
        where,
        orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
        take: page.limit,
        skip: page.offset,
        select: {
          id: true,
          action: true,
          subjectId: true,
          occurredAt: true,
          anchorLeaf: {
            select: {
              batch: {
                select: { number: true, status: true, anchoredAt: true },
              },
            },
          },
        },
      }),
      this.db.activityLog.count({ where }),
    ]);
    return { items, total };
  }

  // What each public entry is about. Only names of public things: events, requests, items, organizations.
  assignmentsById(ids: string[]) {
    return this.db.eventAssignment.findMany({
      where: { id: { in: ids } },
      select: {
        id: true,
        quantity: true,
        item: { select: itemContext },
        stockContribution: {
          select: { participation: { select: { organization } } },
        },
      },
    });
  }

  commitmentsById(ids: string[]) {
    return this.db.commitment.findMany({
      where: { id: { in: ids } },
      select: {
        id: true,
        acceptedQuantity: true,
        item: { select: itemContext },
        contributorOrganization: organization,
      },
    });
  }

  donationsById(ids: string[]) {
    return this.db.donation.findMany({
      where: { id: { in: ids } },
      select: {
        id: true,
        tokenAmount: true,
        item: {
          select: {
            ...itemContext,
            fundsRecipientWallet: { select: { organization } },
          },
        },
      },
    });
  }
}

const itemContext = {
  description: true,
  unit: true,
  request: {
    select: {
      id: true,
      title: true,
      event: { select: { id: true, title: true } },
    },
  },
} satisfies Prisma.RequestItemSelect;
