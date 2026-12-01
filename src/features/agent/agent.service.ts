import { Transactional } from '@nestjs-cls/transactional';
import { ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client.js';
import {
  DecisionOutcome,
  ExecutionStatus,
  MembershipRole,
  MissionStatus,
  RecommendationSource,
  RecommendationStatus,
  RecommendationType,
  RequestItemStatus,
  StockContributionStatus,
} from '../../generated/prisma/enums.js';
import type { AuthenticatedSession, RequestDelegation } from '../auth/session/session.types.js';
import { EventAssignmentService } from '../mission/event-assignment/event-assignment.service.js';
import { VolunteerAssignmentService } from '../mission/volunteer-assignment/volunteer-assignment.service.js';
import { AgentRepository, type RecommendationView } from './agent.repository.js';
import {
  type CreateRecommendationDto,
  type CreateUrgencyDto,
  type DecideRecommendationDto,
  type ListRecommendationsQueryDto,
  type ListRecommendationsResponseDto,
  type RecommendationDto,
  resourceMatchActionSchema,
  volunteerMatchActionSchema,
} from './dto/agent.dto.js';

/** Who may decide each recommendation type, within its reviewer organization (2026-12-01). */
const REVIEWER_ROLES: Record<RecommendationType, MembershipRole[]> = {
  RESOURCE_MATCH: [MembershipRole.LEAD_COORDINATOR],
  MISSION_PROPOSAL: [MembershipRole.LEAD_COORDINATOR],
  VOLUNTEER_MATCH: [MembershipRole.LEAD_COORDINATOR, MembershipRole.COORDINATOR],
  PRIORITY: [MembershipRole.ORG_ADMIN, MembershipRole.LEAD_COORDINATOR, MembershipRole.COORDINATOR],
  DUPLICATION_ALERT: [MembershipRole.ORG_ADMIN, MembershipRole.LEAD_COORDINATOR, MembershipRole.COORDINATOR],
};

/**
 * Agent outputs and the human decisions on them (FR-04, FR-06, FR-14, FR-15; 2026-12-01). Agents write
 * non-binding outputs (urgency, recommendations) here; nothing changes aid data until a permitted person
 * approves, and then the change goes through the same services a person uses by hand, so owner consent and
 * every rule still apply. An approval whose inputs moved on is refused as STALE and executes nothing.
 */
@Injectable()
export class AgentService {
  constructor(
    private readonly repository: AgentRepository,
    private readonly assignments: EventAssignmentService,
    private readonly volunteers: VolunteerAssignmentService,
  ) {}

  async recordUrgency(dto: CreateUrgencyDto): Promise<{ id: string }> {
    if (!(await this.repository.requestExists(dto.requestId))) throw new NotFoundException('Request not found');
    return this.repository.createUrgency({
      requestId: dto.requestId,
      ruleVersion: dto.ruleVersion,
      score: new Prisma.Decimal(dto.score.toFixed(2)),
      scoreBreakdown: dto.scoreBreakdown as Prisma.InputJsonValue,
      safeInputSnapshot: dto.safeInputSnapshot as Prisma.InputJsonValue,
      explanation: dto.explanation,
    });
  }

  /** A background agent's suggestion; it replaces the same agent's still-pending one for the same subject. */
  @Transactional()
  async createAutomated(dto: CreateRecommendationDto): Promise<RecommendationDto> {
    validateAction(dto.type, dto.proposedAction);
    await this.repository.supersede({ type: dto.type, eventId: dto.eventId ?? null, itemId: dto.itemId ?? null, reviewerOrganizationId: dto.reviewerOrganizationId ?? null });
    return toDto(await this.repository.createRecommendation(toCreate(dto, { source: RecommendationSource.AUTOMATED })));
  }

  /** A suggestion the user asked for in the copilot; only someone who could review it may ask for it. */
  async createFromChat(auth: AuthenticatedSession, delegation: RequestDelegation, dto: CreateRecommendationDto): Promise<RecommendationDto> {
    validateAction(dto.type, dto.proposedAction);
    await this.requireReviewer(auth, dto.type, dto.reviewerOrganizationId ?? null);
    return toDto(
      await this.repository.createRecommendation(toCreate(dto, { source: RecommendationSource.CHAT, requestedById: auth.accountId, threadId: delegation.threadId })),
    );
  }

  /** The recommendations the caller may review: their organization's, or (system admin) those with no organization. */
  async list(auth: AuthenticatedSession, query: ListRecommendationsQueryDto): Promise<ListRecommendationsResponseDto> {
    const scope = await this.reviewScope(auth);
    const { items, total } = await this.repository.listForReviewer(
      { reviewerOrganizationId: scope, status: query.status, eventId: query.eventId },
      query,
    );
    return { items: items.map(toDto), total, limit: query.limit, offset: query.offset };
  }

  async get(auth: AuthenticatedSession, id: string): Promise<RecommendationDto> {
    const recommendation = await this.repository.findRecommendation(id);
    if (!recommendation || recommendation.reviewerOrganizationId !== (await this.reviewScope(auth))) throw new NotFoundException('Recommendation not found');
    return toDto(recommendation);
  }

  async reject(auth: AuthenticatedSession, id: string, { reason }: DecideRecommendationDto): Promise<RecommendationDto> {
    const recommendation = await this.decidable(auth, id);
    await this.settleWithDecision(recommendation, auth.accountId, DecisionOutcome.REJECTED, reason);
    return this.get(auth, id);
  }

  /**
   * Re-checks the inputs, then approves and executes in one transaction: every portion is proposed (or every
   * volunteer offered) through the normal services, or none is. Inputs that moved on mark it STALE instead.
   */
  async approve(auth: AuthenticatedSession, id: string, { reason }: DecideRecommendationDto): Promise<RecommendationDto> {
    const recommendation = await this.decidable(auth, id);
    const stale = await this.staleReason(recommendation);
    if (stale) {
      await this.repository.settle(id, RecommendationStatus.STALE, stale);
      throw new ConflictException(`This suggestion is out of date: ${stale}`);
    }
    await this.approveAndExecute(auth, recommendation, reason);
    return this.get(auth, id);
  }

  @Transactional()
  private async approveAndExecute(auth: AuthenticatedSession, recommendation: RecommendationView, reason: string): Promise<void> {
    const decisionId = await this.settleWithDecision(recommendation, auth.accountId, DecisionOutcome.APPROVED, reason);
    const actor = (await this.repository.activeMembership(auth.accountId))!;

    if (recommendation.type === RecommendationType.RESOURCE_MATCH) {
      const { portions } = resourceMatchActionSchema.parse(recommendation.proposedAction);
      const created: string[] = [];
      for (const portion of portions) created.push((await this.assignments.propose(actor, recommendation.eventId!, portion)).id);
      await this.repository.createExecution({
        decisionId,
        assignmentId: created.length === 1 ? created[0] : null,
        status: ExecutionStatus.SUCCEEDED,
        outcomeRef: outcomeRef('assignments', created),
        completedAt: new Date(),
      });
      return;
    }
    if (recommendation.type === RecommendationType.VOLUNTEER_MATCH) {
      const { missionId, membershipIds } = volunteerMatchActionSchema.parse(recommendation.proposedAction);
      for (const membershipId of membershipIds) await this.volunteers.offer(actor, missionId, { membershipId });
      await this.repository.createExecution({ decisionId, status: ExecutionStatus.SUCCEEDED, outcomeRef: outcomeRef(`mission:${missionId}:offers`, membershipIds), completedAt: new Date() });
    }
    // PRIORITY and DUPLICATION_ALERT: the decision is the outcome; nothing to execute.
  }

  private async settleWithDecision(recommendation: RecommendationView, reviewerId: string, outcome: DecisionOutcome, reason: string): Promise<string> {
    const status = outcome === DecisionOutcome.APPROVED ? RecommendationStatus.APPROVED : RecommendationStatus.REJECTED;
    if (!(await this.repository.settle(recommendation.id, status))) throw new ConflictException('This suggestion was already decided');
    return (await this.repository.createDecision({ recommendationId: recommendation.id, reviewerId, outcome, reason })).id;
  }

  private async decidable(auth: AuthenticatedSession, id: string): Promise<RecommendationView> {
    const recommendation = await this.repository.findRecommendation(id);
    if (!recommendation) throw new NotFoundException('Recommendation not found');
    await this.requireReviewer(auth, recommendation.type, recommendation.reviewerOrganizationId);
    if (recommendation.status !== RecommendationStatus.PENDING) throw new ConflictException('This suggestion was already decided');
    return recommendation;
  }

  private async requireReviewer(auth: AuthenticatedSession, type: RecommendationType, reviewerOrganizationId: string | null): Promise<void> {
    if (!reviewerOrganizationId) {
      if (auth.platformRole !== 'SYSTEM_ADMIN') throw new ForbiddenException('Only the system admin reviews this');
      return;
    }
    const membership = await this.repository.activeMembership(auth.accountId);
    if (!membership || membership.organizationId !== reviewerOrganizationId) throw new NotFoundException('Recommendation not found');
    if (!REVIEWER_ROLES[type].includes(membership.role)) throw new ForbiddenException('Your role cannot decide this suggestion');
  }

  /** The organization whose suggestions the caller sees; null for the system admin (suggestions with no organization). */
  private async reviewScope(auth: AuthenticatedSession): Promise<string | null> {
    if (auth.platformRole === 'SYSTEM_ADMIN') return null;
    const membership = await this.repository.activeMembership(auth.accountId);
    if (!membership) throw new ForbiddenException('Suggestions are for organization members');
    return membership.organizationId;
  }

  /** Why the recommendation can no longer run as proposed, or null when its inputs still hold. */
  private async staleReason(recommendation: RecommendationView): Promise<string | null> {
    if (recommendation.type === RecommendationType.RESOURCE_MATCH) {
      const { portions } = resourceMatchActionSchema.parse(recommendation.proposedAction);
      const wanted = new Map<string, Prisma.Decimal>();
      for (const p of portions) wanted.set(p.stockContributionId, (wanted.get(p.stockContributionId) ?? new Prisma.Decimal(0)).plus(p.quantity));
      for (const [contributionId, quantity] of wanted) {
        const stock = await this.repository.contribution(contributionId);
        if (!stock || stock.status !== StockContributionStatus.ACTIVE) return 'a stock declaration is no longer available';
        if (stock.remainingQuantity.lessThan(quantity)) return 'there is less stock left than proposed';
      }
      for (const p of portions) {
        const item = await this.repository.item(p.itemId);
        if (!item || item.status !== RequestItemStatus.OPEN) return 'a request item is no longer open';
      }
    }
    if (recommendation.type === RecommendationType.VOLUNTEER_MATCH) {
      const { missionId } = volunteerMatchActionSchema.parse(recommendation.proposedAction);
      const mission = await this.repository.mission(missionId);
      if (!mission || mission.status !== MissionStatus.CREATED) return 'the mission is no longer open';
    }
    return null;
  }
}

function validateAction(type: RecommendationType, action: Record<string, unknown>): void {
  if (type === RecommendationType.RESOURCE_MATCH) resourceMatchActionSchema.parse(action);
  if (type === RecommendationType.VOLUNTEER_MATCH) volunteerMatchActionSchema.parse(action);
}

function toCreate(dto: CreateRecommendationDto, extra: Partial<Prisma.AgentRecommendationUncheckedCreateInput>): Prisma.AgentRecommendationUncheckedCreateInput {
  return {
    type: dto.type,
    eventId: dto.eventId ?? null,
    itemId: dto.itemId ?? null,
    reviewerOrganizationId: dto.reviewerOrganizationId ?? null,
    ruleVersion: dto.ruleVersion,
    safeInputSnapshot: dto.safeInputSnapshot as Prisma.InputJsonValue,
    proposedAction: dto.proposedAction as Prisma.InputJsonValue,
    scoreBreakdown: (dto.scoreBreakdown ?? undefined) as Prisma.InputJsonValue | undefined,
    explanation: dto.explanation,
    inputHash: dto.inputHash ?? null,
    ...extra,
  };
}

function outcomeRef(prefix: string, ids: string[]): string {
  const full = `${prefix}:${ids.join(',')}`;
  return full.length <= 200 ? full : `${prefix}:${ids.length}`;
}

function toDto(r: RecommendationView): RecommendationDto {
  return {
    id: r.id,
    type: r.type,
    status: r.status,
    source: r.source,
    eventId: r.eventId,
    itemId: r.itemId,
    reviewerOrganizationId: r.reviewerOrganizationId,
    ruleVersion: r.ruleVersion,
    proposedAction: r.proposedAction as Record<string, unknown>,
    scoreBreakdown: (r.scoreBreakdown as Record<string, unknown> | null) ?? null,
    safeInputSnapshot: r.safeInputSnapshot as Record<string, unknown>,
    explanation: r.explanation,
    staleReason: r.staleReason,
    createdAt: r.createdAt.toISOString(),
    decision: r.decision
      ? {
          outcome: r.decision.outcome,
          reason: r.decision.reason,
          reviewerId: r.decision.reviewerId,
          decidedAt: r.decision.decidedAt.toISOString(),
          execution: r.decision.execution ? { status: r.decision.execution.status, outcomeRef: r.decision.execution.outcomeRef } : null,
        }
      : null,
  };
}
