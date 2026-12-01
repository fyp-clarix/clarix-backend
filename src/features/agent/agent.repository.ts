import { TransactionHost } from '@nestjs-cls/transactional';
import type { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma';
import { Injectable } from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client.js';
import { MembershipStatus, RecommendationStatus } from '../../generated/prisma/enums.js';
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

export type RecommendationView = Prisma.AgentRecommendationGetPayload<{ select: typeof recommendationView }>;

@Injectable()
export class AgentRepository {
  constructor(private readonly txHost: TransactionHost<TransactionalAdapterPrisma<PrismaService>>) {}

  createRecommendation(data: Prisma.AgentRecommendationUncheckedCreateInput) {
    return this.txHost.tx.agentRecommendation.create({ data, select: recommendationView });
  }

  /**
   * Replaces the same agent's earlier PENDING suggestion for the same subject: a fresh run supersedes the old
   * one (marked STALE), so a reviewer never sees two versions of one suggestion.
   */
  supersede(where: { type: Prisma.AgentRecommendationWhereInput['type']; eventId?: string | null; itemId?: string | null; reviewerOrganizationId?: string | null }) {
    return this.txHost.tx.agentRecommendation.updateMany({
      where: { ...where, status: RecommendationStatus.PENDING, source: 'AUTOMATED' },
      data: { status: RecommendationStatus.STALE, staleReason: 'Replaced by a newer suggestion' },
    });
  }

  createUrgency(data: Prisma.UrgencyAssessmentUncheckedCreateInput) {
    return this.txHost.tx.urgencyAssessment.create({ data, select: { id: true } });
  }

  findRecommendation(id: string) {
    return this.txHost.tx.agentRecommendation.findUnique({ where: { id }, select: recommendationView });
  }

  async listForReviewer(where: Prisma.AgentRecommendationWhereInput, page: { limit: number; offset: number }) {
    const [items, total] = await Promise.all([
      this.txHost.tx.agentRecommendation.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: page.limit, skip: page.offset, select: recommendationView }),
      this.txHost.tx.agentRecommendation.count({ where }),
    ]);
    return { items, total };
  }

  /** PENDING → APPROVED, REJECTED or STALE, once; false if someone decided it first. */
  async settle(id: string, status: RecommendationStatus, staleReason?: string): Promise<boolean> {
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
    return this.txHost.tx.recommendationExecution.create({ data, select: { id: true } });
  }

  activeMembership(accountId: string) {
    return this.txHost.tx.organizationMembership.findFirst({
      where: { accountId, status: MembershipStatus.ACTIVE },
      select: { id: true, accountId: true, organizationId: true, role: true, volunteerEnabled: true },
    });
  }

  contribution(id: string) {
    return this.txHost.tx.eventStockContribution.findUnique({ where: { id }, select: { remainingQuantity: true, status: true } });
  }

  item(id: string) {
    return this.txHost.tx.requestItem.findUnique({ where: { id }, select: { status: true, targetQuantity: true } });
  }

  mission(id: string) {
    return this.txHost.tx.mission.findUnique({ where: { id }, select: { status: true } });
  }

  requestExists(id: string) {
    return this.txHost.tx.aidRequest.count({ where: { id } });
  }
}
