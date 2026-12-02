import { TransactionHost } from '@nestjs-cls/transactional';
import type { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma';
import { Injectable } from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client.js';
import {
  AccountStatus,
  MissionStatus,
  SettlementStatus,
  VerificationStatus,
  VolunteerAssignmentStatus,
} from '../../generated/prisma/enums.js';
import type { PrismaService } from '../../prisma/prisma.service.js';

export type LeaderboardFilter = {
  category?: string;
  eventId?: string;
  since?: Date;
};

const item = {
  select: {
    description: true,
    category: { select: { code: true, name: true } },
    request: { select: { title: true, event: { select: { title: true } } } },
  },
} as const;

// The completed contributions the leaderboard is built from. Suspended accounts and organizations that are not
// verified are left out.
@Injectable()
export class LeaderboardRepository {
  constructor(
    private readonly txHost: TransactionHost<
      TransactionalAdapterPrisma<PrismaService>
    >,
  ) {}

  private get db() {
    return this.txHost.tx;
  }

  private itemWhere({
    category,
    eventId,
  }: LeaderboardFilter): Prisma.RequestItemWhereInput {
    return {
      ...(category ? { category: { code: category } } : {}),
      ...(eventId ? { request: { eventId } } : {}),
    };
  }

  /** Completed delivery missions, with the volunteers who were on them. */
  completedMissions(filter: LeaderboardFilter) {
    return this.db.commitment.findMany({
      where: {
        mission: { status: MissionStatus.COMPLETED },
        completedAt: filter.since ? { gte: filter.since } : { not: null },
        item: this.itemWhere(filter),
      },
      select: {
        completedAt: true,
        item,
        contributorOrganization: {
          select: {
            id: true,
            name: true,
            logoKey: true,
            verificationStatus: true,
          },
        },
        mission: {
          select: {
            volunteerAssignments: {
              where: {
                status: VolunteerAssignmentStatus.ACCEPTED,
                membership: { account: { status: AccountStatus.ACTIVE } },
              },
              select: {
                membership: {
                  select: {
                    account: {
                      select: { id: true, displayName: true, avatarKey: true },
                    },
                  },
                },
              },
            },
          },
        },
      },
    });
  }

  confirmedDonations(filter: LeaderboardFilter) {
    return this.db.donation.findMany({
      where: {
        status: SettlementStatus.CONFIRMED,
        confirmedAt: filter.since ? { gte: filter.since } : { not: null },
        donor: { status: AccountStatus.ACTIVE },
        item: this.itemWhere(filter),
      },
      select: {
        tokenAmount: true,
        confirmedAt: true,
        item,
        donor: { select: { id: true, displayName: true, avatarKey: true } },
      },
    });
  }

  static readonly VERIFIED = VerificationStatus.VERIFIED;
}
