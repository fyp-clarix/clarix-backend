import { TransactionHost } from '@nestjs-cls/transactional';
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma';
import { Injectable } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client.js';
import {
  AidRequestStatus,
  CommitmentStatus,
  MembershipStatus,
  MissionStatus,
  ParticipationRole,
  ParticipationStatus,
  RequestItemStatus,
  VolunteerAssignmentStatus,
} from '../../generated/prisma/enums.js';
import { PrismaService } from '../../prisma/prisma.service.js';

/**
 * How many volunteers a portion may take. A people-based service portion (unit "person") is capped at its
 * head count; every other portion is uncapped (2026-11-25).
 */
export const volunteerCapOf = (
  unit: string,
  acceptedQuantity: Prisma.Decimal,
): number | null => (unit === 'person' ? acceptedQuantity.toNumber() : null);

export const missionView = {
  id: true,
  status: true,
  createdAt: true,
  commitment: {
    select: {
      id: true,
      status: true,
      acceptedQuantity: true,
      cancelledAt: true,
      cancellationReason: true,
      completedAt: true,
      contributorOrganization: {
        select: { id: true, name: true, logoKey: true },
      },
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
              submittedById: true,
              requestingOrganizationId: true,
              location: {
                select: {
                  id: true,
                  name: true,
                  publicAddress: true,
                  latitude: true,
                  longitude: true,
                },
              },
            },
          },
        },
      },
      // Where the stock left from: the declared event stock's inventory site (2026-12-14, for the event's mission map).
      assignment: {
        select: {
          stockContribution: {
            select: {
              inventory: {
                select: {
                  location: {
                    select: {
                      id: true,
                      name: true,
                      latitude: true,
                      longitude: true,
                    },
                  },
                },
              },
            },
          },
        },
      },
      declaration: {
        select: {
          submittedAt: true,
          claimedQuantity: true,
          proofs: {
            orderBy: [{ uploadedAt: 'asc' }, { id: 'asc' }],
            select: { id: true },
          },
        },
      },
    },
  },
  volunteerAssignments: {
    orderBy: [{ offeredAt: 'asc' }, { id: 'asc' }],
    select: {
      id: true,
      membershipId: true,
      status: true,
      offeredAt: true,
      acceptedAt: true,
      membership: {
        select: {
          account: { select: { id: true, displayName: true, avatarKey: true } },
        },
      },
    },
  },
} satisfies Prisma.MissionSelect;

export type MissionView = Prisma.MissionGetPayload<{
  select: typeof missionView;
}>;

const myAssignmentView = {
  id: true,
  status: true,
  offeredAt: true,
  acceptedAt: true,
  mission: {
    select: {
      id: true,
      status: true,
      commitment: {
        select: {
          acceptedQuantity: true,
          item: {
            select: {
              description: true,
              unit: true,
              request: {
                select: {
                  title: true,
                  location: { select: { name: true, publicAddress: true } },
                  event: { select: { id: true, title: true } },
                },
              },
            },
          },
        },
      },
    },
  },
} satisfies Prisma.VolunteerAssignmentSelect;

export type MyVolunteerAssignmentView = Prisma.VolunteerAssignmentGetPayload<{
  select: typeof myAssignmentView;
}>;

type Page = { limit: number; offset: number };
const OPEN_OFFER = [
  VolunteerAssignmentStatus.OFFERED,
  VolunteerAssignmentStatus.ACCEPTED,
];

@Injectable()
export class MissionRepository {
  constructor(
    private readonly txHost: TransactionHost<
      TransactionalAdapterPrisma<PrismaService>
    >,
  ) {}

  // ── Missions ──

  findMission(id: string): Promise<MissionView | null> {
    return this.txHost.tx.mission.findUnique({
      where: { id },
      select: missionView,
    });
  }

  /** Every live portion of one request item (cancelled ones left out), done first, then on the way. */
  findItemPortions(itemId: string) {
    return this.txHost.tx.commitment.findMany({
      where: {
        itemId,
        status: { in: [CommitmentStatus.ACTIVE, CommitmentStatus.COMPLETED] },
      },
      orderBy: [
        { completedAt: { sort: 'asc', nulls: 'last' } },
        { createdAt: 'asc' },
        { id: 'asc' },
      ],
      select: {
        id: true,
        status: true,
        acceptedQuantity: true,
        cancelledQuantity: true,
        contributorOrganization: { select: { id: true, name: true } },
        item: { select: { targetQuantity: true, unit: true } },
      },
    });
  }

  /** The contributing organization's missions, newest first. */
  findManyForOrganization(
    organizationId: string,
    statuses: MissionStatus[],
    page: Page,
  ): Promise<{ items: MissionView[]; total: number }> {
    return this.findMany(
      {
        status: { in: statuses },
        commitment: { contributorOrganizationId: organizationId },
      },
      page,
    );
  }

  /** Every portion in one event, for its lead organization, newest first. */
  findManyForEvent(
    eventId: string,
    statuses: MissionStatus[],
    page: Page,
    contributorOrganizationId?: string,
  ): Promise<{ items: MissionView[]; total: number }> {
    return this.findMany(
      {
        status: { in: statuses },
        commitment: {
          item: { request: { eventId } },
          ...(contributorOrganizationId ? { contributorOrganizationId } : {}),
        },
      },
      page,
    );
  }

  /** Whether the organization takes part in the event (an active participation, lead or not). */
  async takesPart(eventId: string, organizationId: string): Promise<boolean> {
    const found = await this.txHost.tx.eventParticipation.findFirst({
      where: { eventId, organizationId, status: ParticipationStatus.ACTIVE },
      select: { id: true },
    });
    return found !== null;
  }

  /** Every portion of one request, in any state, oldest first, for its requester to follow. */
  findManyForRequest(requestId: string): Promise<MissionView[]> {
    return this.txHost.tx.mission.findMany({
      where: { commitment: { item: { requestId } } },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: missionView,
    });
  }

  /** Who asked: what the request's viewer check needs. */
  findRequestOwner(requestId: string): Promise<{
    submittedById: string;
    requestingOrganizationId: string | null;
  } | null> {
    return this.txHost.tx.aidRequest.findUnique({
      where: { id: requestId },
      select: { submittedById: true, requestingOrganizationId: true },
    });
  }

  /**
   * The event and its active lead organization (null while it has none): the lead's members see the event's
   * missions, and its lead coordinators may cancel one. Null when the event doesn't exist.
   */
  async findEventLead(
    eventId: string,
  ): Promise<{ leadOrganizationId: string | null } | null> {
    const event = await this.txHost.tx.event.findUnique({
      where: { id: eventId },
      select: {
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
        leadOrganizationId: event.participations[0]?.organizationId ?? null,
      }
    );
  }

  // Locks the commitment row: completion and cancellation both take it first, so the first one wins.
  async lockCommitment(commitmentId: string): Promise<void> {
    await this.txHost.tx
      .$queryRaw`SELECT "id" FROM "Commitment" WHERE "id" = ${commitmentId}::uuid FOR UPDATE`;
  }

  // CREATED → IN_PROGRESS when the first volunteer accepts; later acceptances change nothing.
  async startIfCreated(missionId: string): Promise<boolean> {
    const { count } = await this.txHost.tx.mission.updateMany({
      where: { id: missionId, status: MissionStatus.CREATED },
      data: { status: MissionStatus.IN_PROGRESS },
    });
    return count === 1;
  }

  // ── Volunteers ──

  /** A member of the organization who may be offered its mission: active and volunteer-enabled. */
  findVolunteerCandidate(membershipId: string, organizationId: string) {
    return this.txHost.tx.organizationMembership.findFirst({
      where: {
        id: membershipId,
        organizationId,
        status: MembershipStatus.ACTIVE,
        volunteerEnabled: true,
      },
      select: { id: true, accountId: true },
    });
  }

  // Fails with P2002 on VolunteerAssignment_one_open if this member already has an open offer for it.
  createOffer(
    missionId: string,
    membershipId: string,
  ): Promise<{ id: string }> {
    return this.txHost.tx.volunteerAssignment.create({
      data: { missionId, membershipId },
      select: { id: true },
    });
  }

  /** An offer with who it is for and its mission's state, for the volunteer's accept or decline. */
  findOffer(id: string) {
    return this.txHost.tx.volunteerAssignment.findUnique({
      where: { id },
      select: {
        id: true,
        status: true,
        missionId: true,
        membership: { select: { accountId: true, status: true } },
        mission: { select: { status: true } },
      },
    });
  }

  async acceptOfferIfOffered(id: string): Promise<boolean> {
    const { count } = await this.txHost.tx.volunteerAssignment.updateMany({
      where: { id, status: VolunteerAssignmentStatus.OFFERED },
      data: {
        status: VolunteerAssignmentStatus.ACCEPTED,
        acceptedAt: new Date(),
      },
    });
    return count === 1;
  }

  async declineOfferIfOffered(id: string): Promise<boolean> {
    const { count } = await this.txHost.tx.volunteerAssignment.updateMany({
      where: { id, status: VolunteerAssignmentStatus.OFFERED },
      data: { status: VolunteerAssignmentStatus.DECLINED, endedAt: new Date() },
    });
    return count === 1;
  }

  /**
   * How many volunteers the mission may take (see volunteerCapOf). Read with the commitment locked, so two
   * acceptances at once can't overfill it.
   */
  async findVolunteerCapacity(missionId: string): Promise<{
    commitmentId: string;
    cap: number | null;
    accepted: number;
  } | null> {
    const mission = await this.txHost.tx.mission.findUnique({
      where: { id: missionId },
      select: {
        commitment: {
          select: {
            id: true,
            acceptedQuantity: true,
            item: { select: { unit: true } },
          },
        },
      },
    });
    if (!mission) return null;
    const accepted = await this.txHost.tx.volunteerAssignment.count({
      where: { missionId, status: VolunteerAssignmentStatus.ACCEPTED },
    });
    const { commitment } = mission;
    return {
      commitmentId: commitment.id,
      cap: volunteerCapOf(commitment.item.unit, commitment.acceptedQuantity),
      accepted,
    };
  }

  /** Is this account an accepted volunteer of the mission? Only they declare completion. */
  async isAcceptedVolunteer(
    missionId: string,
    accountId: string,
  ): Promise<boolean> {
    const row = await this.txHost.tx.volunteerAssignment.findFirst({
      where: {
        missionId,
        status: VolunteerAssignmentStatus.ACCEPTED,
        membership: { accountId, status: MembershipStatus.ACTIVE },
      },
      select: { id: true },
    });
    return row !== null;
  }

  /** Offers still waiting when the mission ends: closed as declined, so they can't be accepted afterwards. */
  async closeOpenOffers(missionId: string): Promise<void> {
    await this.txHost.tx.volunteerAssignment.updateMany({
      where: { missionId, status: VolunteerAssignmentStatus.OFFERED },
      data: { status: VolunteerAssignmentStatus.DECLINED, endedAt: new Date() },
    });
  }

  findMyAssignment(id: string): Promise<MyVolunteerAssignmentView | null> {
    return this.txHost.tx.volunteerAssignment.findUnique({
      where: { id },
      select: myAssignmentView,
    });
  }

  async findManyForVolunteer(
    accountId: string,
    statuses: VolunteerAssignmentStatus[],
    page: Page,
  ): Promise<{ items: MyVolunteerAssignmentView[]; total: number }> {
    const where = {
      status: { in: statuses },
      membership: { accountId },
    } satisfies Prisma.VolunteerAssignmentWhereInput;
    const [items, total] = await Promise.all([
      this.txHost.tx.volunteerAssignment.findMany({
        where,
        orderBy: [{ offeredAt: 'desc' }, { id: 'desc' }],
        take: page.limit,
        skip: page.offset,
        select: myAssignmentView,
      }),
      this.txHost.tx.volunteerAssignment.count({ where }),
    ]);
    return { items, total };
  }

  // ── Completion ──

  /**
   * Completes the whole portion once, with its proof: the declaration (claimedQuantity equals the
   * accepted quantity), its photos, and the commitment and mission marked completed. Conditional on the
   * commitment still being ACTIVE, so it loses to nothing that already finished it; returns false then.
   */
  async complete(input: {
    commitmentId: string;
    missionId: string;
    submittedById: string;
    claimedQuantity: Prisma.Decimal;
    proofs: {
      privateObjectRef: string;
      contentType: string;
      byteSize: number;
      sha256: string;
    }[];
  }): Promise<boolean> {
    const now = new Date();
    const { count } = await this.txHost.tx.commitment.updateMany({
      where: { id: input.commitmentId, status: CommitmentStatus.ACTIVE },
      data: { status: CommitmentStatus.COMPLETED, completedAt: now },
    });
    if (count !== 1) return false;

    await this.txHost.tx.completionDeclaration.create({
      data: {
        commitmentId: input.commitmentId,
        submittedById: input.submittedById,
        claimedQuantity: input.claimedQuantity,
        submittedAt: now,
        proofs: {
          create: input.proofs.map((proof) => ({ ...proof, uploadedAt: now })),
        },
      },
    });
    await this.txHost.tx.mission.update({
      where: { id: input.missionId },
      data: { status: MissionStatus.COMPLETED },
    });
    return true;
  }

  /** The item becomes TARGET_MET once its completed quantity reaches the target, and its request once every item has. */
  async markTargetMet(
    itemId: string,
  ): Promise<{ itemMet: boolean; requestMet: boolean }> {
    const item = await this.txHost.tx.requestItem.findUniqueOrThrow({
      where: { id: itemId },
      select: { targetQuantity: true, requestId: true, status: true },
    });
    const completed = await this.txHost.tx.commitment.aggregate({
      where: { itemId, status: CommitmentStatus.COMPLETED },
      _sum: { acceptedQuantity: true },
    });
    const met = (
      completed._sum.acceptedQuantity ?? new Prisma.Decimal(0)
    ).greaterThanOrEqualTo(item.targetQuantity);
    if (!met || item.status !== RequestItemStatus.OPEN)
      return { itemMet: false, requestMet: false };

    await this.txHost.tx.requestItem.update({
      where: { id: itemId },
      data: { status: RequestItemStatus.TARGET_MET },
    });
    const stillOpen = await this.txHost.tx.requestItem.count({
      where: { requestId: item.requestId, status: RequestItemStatus.OPEN },
    });
    if (stillOpen > 0) return { itemMet: true, requestMet: false };

    await this.txHost.tx.aidRequest.update({
      where: { id: item.requestId },
      data: { status: AidRequestStatus.TARGET_MET },
    });
    return { itemMet: true, requestMet: true };
  }

  // ── Cancellation ──

  /**
   * Cancels an unfinished portion once: the commitment (cancelledQuantity = acceptedQuantity, with who,
   * when and why), its mission, and the stock returned to the event contribution it came from. Conditional
   * on ACTIVE, so a portion already completed or cancelled is untouched; returns false then.
   */
  async cancel(input: {
    commitmentId: string;
    missionId: string;
    cancelledById: string;
    reason: string;
  }): Promise<boolean> {
    const commitment = await this.txHost.tx.commitment.findUniqueOrThrow({
      where: { id: input.commitmentId },
      select: {
        acceptedQuantity: true,
        assignment: { select: { stockContributionId: true } },
      },
    });

    const { count } = await this.txHost.tx.commitment.updateMany({
      where: { id: input.commitmentId, status: CommitmentStatus.ACTIVE },
      data: {
        status: CommitmentStatus.CANCELLED,
        cancelledQuantity: commitment.acceptedQuantity,
        cancelledById: input.cancelledById,
        cancelledAt: new Date(),
        cancellationReason: input.reason,
      },
    });
    if (count !== 1) return false;

    await this.txHost.tx.mission.update({
      where: { id: input.missionId },
      data: { status: MissionStatus.CANCELLED },
    });
    if (commitment.assignment) {
      await this.txHost.tx.eventStockContribution.update({
        where: { id: commitment.assignment.stockContributionId },
        data: { remainingQuantity: { increment: commitment.acceptedQuantity } },
      });
    }
    return true;
  }

  // ── Proof ──

  /** One proof photo of the mission, for the permission-checked stream. */
  findProof(missionId: string, proofId: string) {
    return this.txHost.tx.proofArtifact.findFirst({
      where: {
        id: proofId,
        declaration: { commitment: { mission: { id: missionId } } },
      },
      select: {
        id: true,
        privateObjectRef: true,
        contentType: true,
        byteSize: true,
      },
    });
  }

  /** The accounts that are accepted volunteers of a mission, for the proof viewers check. */
  async acceptedVolunteerAccountIds(missionId: string): Promise<string[]> {
    const rows = await this.txHost.tx.volunteerAssignment.findMany({
      where: { missionId, status: VolunteerAssignmentStatus.ACCEPTED },
      select: { membership: { select: { accountId: true } } },
    });
    return rows.map((row) => row.membership.accountId);
  }

  private async findMany(
    where: Prisma.MissionWhereInput,
    page: Page,
  ): Promise<{ items: MissionView[]; total: number }> {
    const [items, total] = await Promise.all([
      this.txHost.tx.mission.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: page.limit,
        skip: page.offset,
        select: missionView,
      }),
      this.txHost.tx.mission.count({ where }),
    ]);
    return { items, total };
  }

  /** Whether a member already has an open offer on the mission (to explain a refused offer). */
  async hasOpenOffer(
    missionId: string,
    membershipId: string,
  ): Promise<boolean> {
    return (
      (await this.txHost.tx.volunteerAssignment.count({
        where: { missionId, membershipId, status: { in: OPEN_OFFER } },
      })) > 0
    );
  }
}
