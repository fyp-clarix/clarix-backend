import { TransactionHost } from '@nestjs-cls/transactional';
import type { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma';
import { Injectable } from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client.js';
import {
  MembershipStatus,
  RecommendationStatus,
} from '../../generated/prisma/enums.js';
import type { PrismaService } from '../../prisma/prisma.service.js';

export const recommendationView = {
  id: true,
  type: true,
  status: true,
  source: true,
  eventId: true,
  itemId: true,
  reviewerOrganizationId: true,
  requestedById: true,
  threadId: true,
  ruleVersion: true,
  proposedAction: true,
  scoreBreakdown: true,
  safeInputSnapshot: true,
  explanation: true,
  staleReason: true,
  inputHash: true,
  createdAt: true,
  // What it is about, by name, so a list can say it in a few words.
  event: { select: { title: true } },
  item: { select: { description: true, request: { select: { title: true } } } },
  decision: {
    select: {
      outcome: true,
      reason: true,
      reviewerId: true,
      decidedAt: true,
      execution: { select: { status: true, outcomeRef: true } },
    },
  },
} satisfies Prisma.AgentRecommendationSelect;

export type RecommendationView = Prisma.AgentRecommendationGetPayload<{
  select: typeof recommendationView;
}>;

@Injectable()
export class AgentRepository {
  constructor(
    private readonly txHost: TransactionHost<
      TransactionalAdapterPrisma<PrismaService>
    >,
  ) {}

  createRecommendation(data: Prisma.AgentRecommendationUncheckedCreateInput) {
    return this.txHost.tx.agentRecommendation.create({
      data,
      select: recommendationView,
    });
  }

  /**
   * Replaces the same agent's earlier PENDING suggestion for the same subject: a fresh run supersedes the old
   * one (marked STALE), so a reviewer never sees two versions of one suggestion.
   */
  supersede(where: {
    type: Prisma.AgentRecommendationWhereInput['type'];
    eventId?: string | null;
    itemId?: string | null;
    reviewerOrganizationId?: string | null;
  }) {
    return this.txHost.tx.agentRecommendation.updateMany({
      where: {
        ...where,
        status: RecommendationStatus.PENDING,
        source: 'AUTOMATED',
      },
      data: {
        status: RecommendationStatus.STALE,
        staleReason: 'Replaced by a newer suggestion',
      },
    });
  }

  /** The same as supersede, keyed by what the suggestion is about (a mission, a pair of requests, an appeal). */
  supersedeKey(
    type: Prisma.AgentRecommendationWhereInput['type'],
    subjectKey: string,
  ) {
    return this.txHost.tx.agentRecommendation.updateMany({
      where: {
        type,
        subjectKey,
        status: RecommendationStatus.PENDING,
        source: 'AUTOMATED',
      },
      data: {
        status: RecommendationStatus.STALE,
        staleReason: 'Replaced by a newer suggestion',
      },
    });
  }

  /** What a stalled-mission reminder needs: names, the contributing organization and the volunteers. */
  async reminderContext(missionId: string) {
    const mission = await this.txHost.tx.mission.findUnique({
      where: { id: missionId },
      select: {
        commitment: {
          select: {
            contributorOrganizationId: true,
            item: {
              select: {
                description: true,
                request: { select: { title: true } },
              },
            },
          },
        },
        volunteerAssignments: {
          select: { status: true, membership: { select: { accountId: true } } },
        },
      },
    });
    if (!mission) return null;
    return {
      contributorOrganizationId: mission.commitment.contributorOrganizationId,
      itemDescription: mission.commitment.item.description,
      requestTitle: mission.commitment.item.request.title,
      volunteers: mission.volunteerAssignments.map((v) => ({
        status: v.status,
        accountId: v.membership.accountId,
      })),
    };
  }

  createBriefing(data: Prisma.AgentBriefingUncheckedCreateInput) {
    return this.txHost.tx.agentBriefing.create({ data, select: { id: true } });
  }

  latestBriefing(eventId: string) {
    return this.txHost.tx.agentBriefing.findFirst({
      where: { eventId },
      orderBy: { createdAt: 'desc' },
    });
  }

  /** The newest assessment of a request, with any override a person set on it. */
  latestAssessment(requestId: string) {
    return this.txHost.tx.urgencyAssessment.findFirst({
      where: { requestId },
      orderBy: { assessedAt: 'desc' },
      select: {
        id: true,
        score: true,
        overrideById: true,
        overrideScore: true,
        overrideReason: true,
        overriddenAt: true,
      },
    });
  }

  setOverride(
    id: string,
    data: {
      overrideById: string | null;
      overrideScore: Prisma.Decimal | null;
      overrideReason: string | null;
      overriddenAt: Date | null;
    },
  ) {
    return this.txHost.tx.urgencyAssessment.update({
      where: { id },
      data,
      select: { id: true },
    });
  }

  /** Whose call a request's urgency is: the event lead's organization, or null for an appeal (the system admin). */
  async urgencyOwner(
    requestId: string,
  ): Promise<{
    found: boolean;
    appeal: boolean;
    leadOrganizationId: string | null;
  }> {
    const request = await this.txHost.tx.aidRequest.findUnique({
      where: { id: requestId },
      select: {
        eventId: true,
        event: {
          select: {
            participations: {
              where: { role: 'LEAD', status: 'ACTIVE' },
              select: { organizationId: true },
            },
          },
        },
      },
    });
    if (!request)
      return { found: false, appeal: false, leadOrganizationId: null };
    return {
      found: true,
      appeal: request.eventId === null,
      leadOrganizationId:
        request.event?.participations[0]?.organizationId ?? null,
    };
  }

  createUrgency(data: Prisma.UrgencyAssessmentUncheckedCreateInput) {
    return this.txHost.tx.urgencyAssessment.create({
      data,
      select: { id: true },
    });
  }

  findRecommendation(id: string) {
    return this.txHost.tx.agentRecommendation.findUnique({
      where: { id },
      select: recommendationView,
    });
  }

  async listForReviewer(
    where: Prisma.AgentRecommendationWhereInput,
    page: { limit: number; offset: number },
  ) {
    const [items, total] = await Promise.all([
      this.txHost.tx.agentRecommendation.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: page.limit,
        skip: page.offset,
        select: recommendationView,
      }),
      this.txHost.tx.agentRecommendation.count({ where }),
    ]);
    return { items, total };
  }

  /** PENDING → APPROVED, REJECTED or STALE, once; false if someone decided it first. */
  async settle(
    id: string,
    status: RecommendationStatus,
    staleReason?: string,
  ): Promise<boolean> {
    const { count } = await this.txHost.tx.agentRecommendation.updateMany({
      where: { id, status: RecommendationStatus.PENDING },
      data: { status, staleReason: staleReason ?? null },
    });
    return count === 1;
  }

  createDecision(data: Prisma.HumanDecisionUncheckedCreateInput) {
    return this.txHost.tx.humanDecision.create({ data, select: { id: true } });
  }

  createExecution(data: Prisma.RecommendationExecutionUncheckedCreateInput) {
    return this.txHost.tx.recommendationExecution.create({
      data,
      select: { id: true },
    });
  }

  activeMembership(accountId: string) {
    return this.txHost.tx.organizationMembership.findFirst({
      where: { accountId, status: MembershipStatus.ACTIVE },
      select: {
        id: true,
        accountId: true,
        organizationId: true,
        role: true,
        volunteerEnabled: true,
      },
    });
  }

  contribution(id: string) {
    return this.txHost.tx.eventStockContribution.findUnique({
      where: { id },
      select: { remainingQuantity: true, status: true },
    });
  }

  item(id: string) {
    return this.txHost.tx.requestItem.findUnique({
      where: { id },
      select: { status: true, targetQuantity: true },
    });
  }

  event(id: string) {
    return this.txHost.tx.event.findUnique({
      where: { id },
      select: { status: true },
    });
  }

  /** The PENDING suggestions a reviewer would see, to re-check before listing them (2026-12-14). */
  pendingForReviewer(where: Prisma.AgentRecommendationWhereInput) {
    return this.txHost.tx.agentRecommendation.findMany({
      where: { ...where, status: RecommendationStatus.PENDING },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 200,
      select: recommendationView,
    });
  }

  mission(id: string) {
    return this.txHost.tx.mission.findUnique({
      where: { id },
      select: { status: true },
    });
  }

  /** A completed mission's request, item and contributor, for a delivery evidence flag (2026-12-14). */
  evidenceSubject(missionId: string) {
    return this.txHost.tx.mission.findUnique({
      where: { id: missionId },
      select: {
        commitment: {
          select: {
            contributorOrganization: { select: { name: true } },
            item: {
              select: {
                description: true,
                request: { select: { id: true, eventId: true, title: true, submittedById: true, requestingOrganizationId: true } },
              },
            },
          },
        },
      },
    });
  }

  /** Display names for a notification about a suggestion. */
  async subjectNames(
    eventId: string | null,
    itemId: string | null,
  ): Promise<{ eventTitle: string | null; itemDescription: string | null }> {
    const [event, item] = await Promise.all([
      eventId
        ? this.txHost.tx.event.findUnique({
            where: { id: eventId },
            select: { title: true },
          })
        : null,
      itemId
        ? this.txHost.tx.requestItem.findUnique({
            where: { id: itemId },
            select: { description: true },
          })
        : null,
    ]);
    return {
      eventTitle: event?.title ?? null,
      itemDescription: item?.description ?? null,
    };
  }

  /** The newest assessment of each request in an event, or of each appeal (eventId null). */
  latestUrgency(eventId: string | null) {
    return this.txHost.tx.urgencyAssessment.findMany({
      where: { request: { eventId } },
      distinct: ['requestId'],
      orderBy: [{ requestId: 'asc' }, { assessedAt: 'desc' }],
      select: {
        requestId: true,
        ruleVersion: true,
        score: true,
        scoreBreakdown: true,
        explanation: true,
        assessedAt: true,
        overrideScore: true,
        overrideReason: true,
        request: { select: { title: true, status: true } },
      },
    });
  }

  /** Whether the account belongs to an organization taking part in the event (lead or participant). */
  async takesPart(eventId: string, accountId: string): Promise<boolean> {
    const count = await this.txHost.tx.eventParticipation.count({
      where: {
        eventId,
        status: 'ACTIVE',
        organization: {
          memberships: { some: { accountId, status: MembershipStatus.ACTIVE } },
        },
      },
    });
    return count > 0;
  }

  requestExists(id: string) {
    return this.txHost.tx.aidRequest.count({ where: { id } });
  }
}
