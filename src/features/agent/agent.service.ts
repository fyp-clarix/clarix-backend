import { z } from 'zod';
import { Transactional } from '@nestjs-cls/transactional';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client.js';
import {
  DecisionOutcome,
  ExecutionStatus,
  MembershipRole,
  MissionStatus,
  RecommendationSource,
  RecommendationStatus,
  RecommendationType,
  EventStatus,
  RequestItemStatus,
  StockContributionStatus,
} from '../../generated/prisma/enums.js';
import type {
  AuthenticatedSession,
  RequestDelegation,
} from '../auth/session/session.types.js';
import { DelegationService } from '../auth/delegation/delegation.service.js';
import { DomainEventService } from '../domain-event/domain-event.service.js';
import { AgentsClient } from './client/agents.client.js';
import { recipients } from '../notification/recipients.js';
import { EventAssignmentService } from '../mission/event-assignment/event-assignment.service.js';
import { VolunteerAssignmentService } from '../mission/volunteer-assignment/volunteer-assignment.service.js';
import {
  AgentRepository,
  type RecommendationView,
} from './agent.repository.js';
import {
  type CreateAutomatedRecommendationDto,
  type CreateRecommendationDto,
  type CreateUrgencyDto,
  type RefreshRecommendationsDto,
  type DecideRecommendationDto,
  type ListRecommendationsQueryDto,
  type ListRecommendationsResponseDto,
  type RecommendationDto,
  type UrgencyListDto,
  type BriefingDto,
  type CreateBriefingDto,
  type CreateReminderDto,
  type OverrideUrgencyDto,
  resourceMatchActionSchema,
  evidenceFlagActionSchema,
  reviewFlagActionSchema,
  volunteerMatchActionSchema,
} from './dto/agent.dto.js';
import { roleAllows } from '../organization/membership/membership.roles.js';

/** Who may decide each recommendation type, within its reviewer organization (2026-12-01). */
const REVIEWER_ROLES: Record<RecommendationType, MembershipRole[]> = {
  RESOURCE_MATCH: [MembershipRole.LEAD_COORDINATOR],
  MISSION_PROPOSAL: [MembershipRole.LEAD_COORDINATOR],
  VOLUNTEER_MATCH: [
    MembershipRole.LEAD_COORDINATOR,
    MembershipRole.COORDINATOR,
  ],
  PRIORITY: [
    MembershipRole.ORG_ADMIN,
    MembershipRole.LEAD_COORDINATOR,
    MembershipRole.COORDINATOR,
  ],
  DUPLICATION_ALERT: [
    MembershipRole.ORG_ADMIN,
    MembershipRole.LEAD_COORDINATOR,
    MembershipRole.COORDINATOR,
  ],
  SHORTAGE_ALERT: [MembershipRole.LEAD_COORDINATOR],
  REVIEW_FLAG: [MembershipRole.LEAD_COORDINATOR],
};

/** How long a reviewer's refresh waits for the agents service to compute matches. */
const MATCHES_TIMEOUT_MS = 20 * 1000;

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
    private readonly domainEvents: DomainEventService,
    private readonly agents: AgentsClient,
    private readonly delegation: DelegationService,
  ) {}

  /** A new assessment from the triage agent. A person's override carries forward, so re-scoring never undoes it. */
  async recordUrgency(dto: CreateUrgencyDto): Promise<{ id: string }> {
    if (!(await this.repository.requestExists(dto.requestId)))
      throw new NotFoundException('Request not found');
    const previous = await this.repository.latestAssessment(dto.requestId);
    const carried =
      previous?.overrideScore != null
        ? {
            overrideById: previous.overrideById,
            overrideScore: previous.overrideScore,
            overrideReason: previous.overrideReason,
            overriddenAt: previous.overriddenAt,
          }
        : {};
    return this.repository.createUrgency({
      ...carried,
      requestId: dto.requestId,
      ruleVersion: dto.ruleVersion,
      score: new Prisma.Decimal(dto.score.toFixed(2)),
      scoreBreakdown: dto.scoreBreakdown as Prisma.InputJsonValue,
      safeInputSnapshot: dto.safeInputSnapshot as Prisma.InputJsonValue,
      explanation: dto.explanation,
    });
  }

  /**
   * A reminder about a mission that isn't moving (2026-12-01): non-binding, so the agent may send it on its own.
   * Recipients follow the stage; the source key allows one a day per mission and stage.
   */
  async remind({ missionId, stage, hours }: CreateReminderDto): Promise<void> {
    const mission = await this.repository.reminderContext(missionId);
    if (!mission) throw new NotFoundException('Mission not found');
    const offered = mission.volunteers
      .filter((v) => v.status === 'OFFERED')
      .map((v) => recipients.account(v.accountId));
    const accepted = mission.volunteers
      .filter((v) => v.status === 'ACCEPTED')
      .map((v) => recipients.account(v.accountId));
    const to =
      stage === 'NO_VOLUNTEER'
        ? [recipients.coordinators(mission.contributorOrganizationId)]
        : stage === 'OFFER_UNANSWERED'
          ? offered
          : [
              ...accepted,
              recipients.coordinators(mission.contributorOrganizationId),
            ];
    if (to.length === 0) return;
    await this.domainEvents.emit({
      notify: [
        {
          type: 'MISSION_STALLED',
          to,
          subjectType: 'Mission',
          subjectId: missionId,
          params: {
            itemDescription: mission.itemDescription,
            requestTitle: mission.requestTitle,
            stage,
            hours,
          },
          sourceKey: `stalled:${missionId}:${stage}:${new Date().toISOString().slice(0, 10)}`,
        },
      ],
    });
  }

  /** An event briefing (FR-13), written by the briefing agent from facts it computed. */
  async recordBriefing(dto: CreateBriefingDto): Promise<{ id: string }> {
    return this.repository.createBriefing({
      eventId: dto.eventId,
      ruleVersion: dto.ruleVersion,
      facts: dto.facts as Prisma.InputJsonValue,
      factsHash: dto.factsHash,
      summary: dto.summary,
      writtenBy: dto.writtenBy,
    });
  }

  /** The newest briefing of an event, for members of organizations taking part, and the system admin. */
  async eventBriefing(
    auth: AuthenticatedSession,
    eventId: string,
  ): Promise<BriefingDto> {
    if (
      auth.platformRole !== 'SYSTEM_ADMIN' &&
      !(await this.repository.takesPart(eventId, auth.accountId))
    ) {
      throw new NotFoundException('Event not found');
    }
    const briefing = await this.repository.latestBriefing(eventId);
    if (!briefing) throw new NotFoundException('No briefing yet');
    return {
      eventId: briefing.eventId,
      summary: briefing.summary,
      facts: briefing.facts as Record<string, unknown>,
      writtenBy: briefing.writtenBy,
      ruleVersion: briefing.ruleVersion,
      createdAt: briefing.createdAt.toISOString(),
    };
  }

  /**
   * A person's urgency for a request in place of the agent's (FR-04; 2026-12-01): the event lead's lead coordinators
   * for an event request, the system admin for an appeal. The reason is kept on the assessment, not in the public log.
   */
  @Transactional()
  async overrideUrgency(
    auth: AuthenticatedSession,
    requestId: string,
    dto: OverrideUrgencyDto | null,
  ): Promise<void> {
    await this.requireUrgencyOwner(auth, requestId);
    const latest = await this.repository.latestAssessment(requestId);
    if (!latest)
      throw new ConflictException('This request has no urgency score yet');
    const before = Number(latest.score);
    const previousOverride =
      latest.overrideScore === null ? null : Number(latest.overrideScore);
    if (dto) {
      await this.repository.setOverride(latest.id, {
        overrideById: auth.accountId,
        overrideScore: new Prisma.Decimal(dto.score.toFixed(2)),
        overrideReason: dto.reason,
        overriddenAt: new Date(),
      });
      await this.domainEvents.emit({
        log: {
          action: 'URGENCY_OVERRIDDEN',
          actorId: auth.accountId,
          subjectType: 'AidRequest',
          subjectId: requestId,
          safeBefore: { score: before, overrideScore: previousOverride },
          safeAfter: { overrideScore: dto.score },
        },
      });
      return;
    }
    if (previousOverride === null) return;
    await this.repository.setOverride(latest.id, {
      overrideById: null,
      overrideScore: null,
      overrideReason: null,
      overriddenAt: null,
    });
    await this.domainEvents.emit({
      log: {
        action: 'URGENCY_OVERRIDE_CLEARED',
        actorId: auth.accountId,
        subjectType: 'AidRequest',
        subjectId: requestId,
        safeBefore: { overrideScore: previousOverride },
        safeAfter: { overrideScore: null },
      },
    });
  }

  private async requireUrgencyOwner(
    auth: AuthenticatedSession,
    requestId: string,
  ): Promise<void> {
    const owner = await this.repository.urgencyOwner(requestId);
    if (!owner.found) throw new NotFoundException('Request not found');
    if (owner.appeal) {
      if (auth.platformRole !== 'SYSTEM_ADMIN')
        throw new ForbiddenException(
          "Only the system admin sets an appeal's urgency",
        );
      return;
    }
    const membership = await this.repository.activeMembership(auth.accountId);
    if (
      !membership ||
      membership.organizationId !== owner.leadOrganizationId ||
      !roleAllows(membership.role, [MembershipRole.LEAD_COORDINATOR])
    ) {
      throw new ForbiddenException(
        "Only the event lead's org admins and lead coordinators set a request's urgency",
      );
    }
  }

  /** Urgency of an event's requests (FR-04), for members of organizations taking part, and the system admin. */
  async eventUrgency(
    auth: AuthenticatedSession,
    eventId: string,
  ): Promise<UrgencyListDto> {
    if (
      auth.platformRole !== 'SYSTEM_ADMIN' &&
      !(await this.repository.takesPart(eventId, auth.accountId))
    ) {
      throw new NotFoundException('Event not found');
    }
    return toUrgencyList(await this.repository.latestUrgency(eventId));
  }

  /** Urgency of the open appeals, for the system admin. */
  async appealUrgency(): Promise<UrgencyListDto> {
    return toUrgencyList(await this.repository.latestUrgency(null));
  }

  /** A background agent's suggestion; it replaces the same agent's still-pending one for the same subject. */
  @Transactional()
  async createAutomated(
    dto: CreateAutomatedRecommendationDto,
  ): Promise<RecommendationDto> {
    validateAction(dto.type, dto.proposedAction);
    await this.checkEvidenceFlag(dto);
    const replaced = dto.subjectKey
      ? await this.repository.supersedeKey(dto.type, dto.subjectKey)
      : await this.repository.supersede({
          type: dto.type,
          eventId: dto.eventId ?? null,
          itemId: dto.itemId ?? null,
          reviewerOrganizationId: dto.reviewerOrganizationId ?? null,
        });
    const created = await this.repository.createRecommendation(
      toCreate(dto, { source: RecommendationSource.AUTOMATED }),
    );
    // Only a suggestion that is new for its subject is announced; a refreshed one replaces the one already seen.
    // One made for a reviewer who asked for a refresh is not announced at all (announce: false, 2026-12-16).
    if (dto.announce && replaced.count === 0) await this.announce(created);
    return toDto(created);
  }

  /** An evidence flag must name a mission of the request it names, in its event, reviewed by that event's lead. */
  private async checkEvidenceFlag(dto: CreateRecommendationDto): Promise<void> {
    const flag = evidenceFlagActionSchema.safeParse(dto.proposedAction);
    if (dto.type !== RecommendationType.REVIEW_FLAG || !flag.success) return;
    const request = (await this.repository.evidenceSubject(flag.data.missionId))?.commitment.item.request;
    if (!request || request.id !== flag.data.requestId || !dto.eventId || request.eventId !== dto.eventId)
      throw new BadRequestException('The evidence flag names a mission outside its request or event');
  }

  private async announce(recommendation: RecommendationView): Promise<void> {
    const flag = evidenceFlagActionSchema.safeParse(recommendation.proposedAction);
    if (recommendation.type === RecommendationType.REVIEW_FLAG && flag.success) return this.announceEvidence(recommendation, flag.data);
    const names = await this.repository.subjectNames(
      recommendation.eventId,
      recommendation.itemId,
    );
    await this.domainEvents.emit({
      notify: [
        {
          type: 'RECOMMENDATION_READY',
          to: [reviewers(recommendation)],
          subjectType: 'AgentRecommendation',
          subjectId: recommendation.id,
          params: {
            recommendationType: recommendation.type,
            eventTitle: names.eventTitle,
            itemDescription: names.itemDescription,
          },
          sourceKey: `recommendation:${recommendation.id}`,
        },
      ],
    });
  }

  /**
   * A delivery evidence flag (2026-12-14) is told to the requester as well as the lead, with the reasons, and links to
   * the mission. It changes nothing: the mission stays completed and the portion counted until a person acts.
   */
  private async announceEvidence(recommendation: RecommendationView, flag: z.infer<typeof evidenceFlagActionSchema>): Promise<void> {
    const subject = await this.repository.evidenceSubject(flag.missionId);
    if (!subject) return;
    const { item, contributorOrganization } = subject.commitment;
    await this.domainEvents.emit({
      notify: [
        {
          type: 'DELIVERY_EVIDENCE_FLAGGED',
          to: [recipients.requester(item.request), ...recipients.lead(recommendation.reviewerOrganizationId)],
          subjectType: 'Mission',
          subjectId: flag.missionId,
          params: {
            itemDescription: item.description,
            requestTitle: item.request.title,
            organizationName: contributorOrganization.name,
            reasons: flag.reasons,
          },
          sourceKey: `recommendation:${recommendation.id}`,
        },
      ],
    });
  }

  /** A suggestion the user asked for in the copilot; only someone who could review it may ask for it. */
  async createFromChat(
    auth: AuthenticatedSession,
    delegation: RequestDelegation,
    dto: CreateRecommendationDto,
  ): Promise<RecommendationDto> {
    validateAction(dto.type, dto.proposedAction);
    await this.requireReviewer(
      auth,
      dto.type,
      dto.reviewerOrganizationId ?? null,
    );
    return toDto(
      await this.repository.createRecommendation(
        toCreate(dto, {
          source: RecommendationSource.CHAT,
          requestedById: auth.accountId,
          threadId: delegation.threadId,
        }),
      ),
    );
  }

  /** The recommendations the caller may review: their organization's, or (system admin) those with no organization. */
  async list(
    auth: AuthenticatedSession,
    query: ListRecommendationsQueryDto,
  ): Promise<ListRecommendationsResponseDto> {
    const scope = await this.reviewScope(auth);
    if (!query.status || query.status === RecommendationStatus.PENDING)
      await this.sweep({
        reviewerOrganizationId: scope,
        eventId: query.eventId,
      });
    const { items, total } = await this.repository.listForReviewer(
      {
        reviewerOrganizationId: scope,
        status: query.status,
        eventId: query.eventId,
      },
      query,
    );
    return {
      items: items.map(toDto),
      total,
      limit: query.limit,
      offset: query.offset,
    };
  }

  /**
   * A reviewer asks for fresh matches (2026-12-16): the agents service computes them now, as this user reading
   * with a read-only token, and records them through createAutomated without a notice. Then anything pending that
   * no longer holds is marked STALE, so the next list shows only what can still be approved.
   */
  async refresh(
    auth: AuthenticatedSession,
    dto: RefreshRecommendationsDto,
  ): Promise<void> {
    const scope = await this.reviewScope(auth);
    if (!this.agents.configured || !this.delegation.enabled)
      throw new ServiceUnavailableException(
        'The copilot is not available right now',
      );
    const answer = await this.agents.post(
      '/v1/matches',
      {
        accountId: auth.accountId,
        platformRole: auth.platformRole,
        delegatedToken: this.delegation.mintReadOnly(auth),
        ...(dto.eventId && { eventId: dto.eventId }),
      },
      MATCHES_TIMEOUT_MS,
    );
    // Its answer carries nothing the backend needs; read it so the connection is released.
    await answer.arrayBuffer().catch(() => undefined);
    await this.sweep({ reviewerOrganizationId: scope, eventId: dto.eventId });
  }

  /** The stale check over every pending suggestion; the agents service asks for it after a change it hears. */
  sweepAll(): Promise<void> {
    return this.sweep({});
  }

  async get(
    auth: AuthenticatedSession,
    id: string,
  ): Promise<RecommendationDto> {
    const recommendation = await this.repository.findRecommendation(id);
    if (
      !recommendation ||
      recommendation.reviewerOrganizationId !== (await this.reviewScope(auth))
    )
      throw new NotFoundException('Recommendation not found');
    return toDto(recommendation);
  }

  async reject(
    auth: AuthenticatedSession,
    id: string,
    { reason }: DecideRecommendationDto,
  ): Promise<RecommendationDto> {
    const recommendation = await this.decidable(auth, id);
    await this.settleWithDecision(
      recommendation,
      auth.accountId,
      DecisionOutcome.REJECTED,
      reason,
    );
    return this.get(auth, id);
  }

  /**
   * Re-checks the inputs, then approves and executes in one transaction: every portion is proposed (or every
   * volunteer offered) through the normal services, or none is. Inputs that moved on mark it STALE instead.
   */
  async approve(
    auth: AuthenticatedSession,
    id: string,
    { reason }: DecideRecommendationDto,
  ): Promise<RecommendationDto> {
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
  private async approveAndExecute(
    auth: AuthenticatedSession,
    recommendation: RecommendationView,
    reason: string,
  ): Promise<void> {
    const decisionId = await this.settleWithDecision(
      recommendation,
      auth.accountId,
      DecisionOutcome.APPROVED,
      reason,
    );
    const actor = (await this.repository.activeMembership(auth.accountId))!;

    if (recommendation.type === RecommendationType.RESOURCE_MATCH) {
      const { portions } = resourceMatchActionSchema.parse(
        recommendation.proposedAction,
      );
      const created: string[] = [];
      for (const portion of portions)
        created.push(
          (
            await this.assignments.propose(
              actor,
              recommendation.eventId!,
              portion,
            )
          ).id,
        );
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
      const { missionId, membershipIds } = volunteerMatchActionSchema.parse(
        recommendation.proposedAction,
      );
      for (const membershipId of membershipIds)
        await this.volunteers.offer(actor, missionId, { membershipId });
      await this.repository.createExecution({
        decisionId,
        status: ExecutionStatus.SUCCEEDED,
        outcomeRef: outcomeRef(`mission:${missionId}:offers`, membershipIds),
        completedAt: new Date(),
      });
    }
    // PRIORITY and DUPLICATION_ALERT: the decision is the outcome; nothing to execute.
  }

  /** The decision and its audit entry together (FR-14); the reason stays in HumanDecision, not the public log. */
  @Transactional()
  private async settleWithDecision(
    recommendation: RecommendationView,
    reviewerId: string,
    outcome: DecisionOutcome,
    reason: string,
  ): Promise<string> {
    const approved = outcome === DecisionOutcome.APPROVED;
    if (
      !(await this.repository.settle(
        recommendation.id,
        approved
          ? RecommendationStatus.APPROVED
          : RecommendationStatus.REJECTED,
      ))
    ) {
      throw new ConflictException('This suggestion was already decided');
    }
    const decision = await this.repository.createDecision({
      recommendationId: recommendation.id,
      reviewerId,
      outcome,
      reason,
    });
    await this.domainEvents.emit({
      log: approved
        ? {
            action: 'RECOMMENDATION_APPROVED',
            actorId: reviewerId,
            subjectType: 'AgentRecommendation',
            subjectId: recommendation.id,
            safeBefore: { status: 'PENDING' },
            safeAfter: { type: recommendation.type, status: 'APPROVED' },
          }
        : {
            action: 'RECOMMENDATION_REJECTED',
            actorId: reviewerId,
            subjectType: 'AgentRecommendation',
            subjectId: recommendation.id,
            safeBefore: { status: 'PENDING' },
            safeAfter: { type: recommendation.type, status: 'REJECTED' },
          },
    });
    return decision.id;
  }

  private async decidable(
    auth: AuthenticatedSession,
    id: string,
  ): Promise<RecommendationView> {
    const recommendation = await this.repository.findRecommendation(id);
    if (!recommendation)
      throw new NotFoundException('Recommendation not found');
    await this.requireReviewer(
      auth,
      recommendation.type,
      recommendation.reviewerOrganizationId,
    );
    if (recommendation.status !== RecommendationStatus.PENDING)
      throw new ConflictException('This suggestion was already decided');
    return recommendation;
  }

  private async requireReviewer(
    auth: AuthenticatedSession,
    type: RecommendationType,
    reviewerOrganizationId: string | null,
  ): Promise<void> {
    if (!reviewerOrganizationId) {
      if (auth.platformRole !== 'SYSTEM_ADMIN')
        throw new ForbiddenException('Only the system admin reviews this');
      return;
    }
    const membership = await this.repository.activeMembership(auth.accountId);
    if (!membership || membership.organizationId !== reviewerOrganizationId)
      throw new NotFoundException('Recommendation not found');
    if (!roleAllows(membership.role, REVIEWER_ROLES[type]))
      throw new ForbiddenException('Your role cannot decide this suggestion');
  }

  /** The organization whose suggestions the caller sees; null for the system admin (suggestions with no organization). */
  private async reviewScope(
    auth: AuthenticatedSession,
  ): Promise<string | null> {
    if (auth.platformRole === 'SYSTEM_ADMIN') return null;
    const membership = await this.repository.activeMembership(auth.accountId);
    if (!membership)
      throw new ForbiddenException('Suggestions are for organization members');
    return membership.organizationId;
  }

  /** Why the recommendation can no longer run as proposed, or null when its inputs still hold. */
  /**
   * Marks STALE every pending suggestion whose inputs moved on since it was made: a mission cancelled or under
   * way, an item closed, stock taken, an event no longer active (2026-12-14). Run before a reviewer lists them, so
   * a suggestion never outlives what it was about; approve still re-checks under its own transaction.
   */
  private async sweep(
    where: Prisma.AgentRecommendationWhereInput,
  ): Promise<void> {
    for (const recommendation of await this.repository.pendingForReviewer(
      where,
    )) {
      const stale = await this.staleReason(recommendation);
      if (stale)
        await this.repository.settle(
          recommendation.id,
          RecommendationStatus.STALE,
          stale,
        );
    }
  }

  private async staleReason(
    recommendation: RecommendationView,
  ): Promise<string | null> {
    if (recommendation.eventId) {
      const event = await this.repository.event(recommendation.eventId);
      if (!event || event.status !== EventStatus.ACTIVE)
        return 'the event is no longer active';
    }
    // Any suggestion about one item: once it is closed (met, cancelled), there is nothing left to suggest.
    if (
      recommendation.itemId &&
      recommendation.type !== RecommendationType.RESOURCE_MATCH
    ) {
      const item = await this.repository.item(recommendation.itemId);
      if (!item || item.status !== RequestItemStatus.OPEN)
        return 'the request item is no longer open';
    }
    if (recommendation.type === RecommendationType.RESOURCE_MATCH) {
      const { portions } = resourceMatchActionSchema.parse(
        recommendation.proposedAction,
      );
      const wanted = new Map<string, Prisma.Decimal>();
      for (const p of portions)
        wanted.set(
          p.stockContributionId,
          (wanted.get(p.stockContributionId) ?? new Prisma.Decimal(0)).plus(
            p.quantity,
          ),
        );
      for (const [contributionId, quantity] of wanted) {
        const stock = await this.repository.contribution(contributionId);
        if (!stock || stock.status !== StockContributionStatus.ACTIVE)
          return 'a stock declaration is no longer available';
        if (stock.remainingQuantity.lessThan(quantity))
          return 'there is less stock left than proposed';
      }
      for (const p of portions) {
        const item = await this.repository.item(p.itemId);
        if (!item || item.status !== RequestItemStatus.OPEN)
          return 'a request item is no longer open';
      }
    }
    if (recommendation.type === RecommendationType.VOLUNTEER_MATCH) {
      const { missionId } = volunteerMatchActionSchema.parse(
        recommendation.proposedAction,
      );
      const mission = await this.repository.mission(missionId);
      if (!mission || mission.status !== MissionStatus.CREATED)
        return 'the mission is no longer open';
    }
    return null;
  }
}

/** The proposed action must have its type's shape; a malformed one is the caller's mistake (400), never a 500. */
function validateAction(
  type: RecommendationType,
  action: Record<string, unknown>,
): void {
  const schema =
    type === RecommendationType.RESOURCE_MATCH
      ? resourceMatchActionSchema
      : type === RecommendationType.VOLUNTEER_MATCH
        ? volunteerMatchActionSchema
        : type === RecommendationType.REVIEW_FLAG
          ? reviewFlagActionSchema
          : null;
  const result = schema?.safeParse(action);
  if (result && !result.success) {
    throw new BadRequestException(
      `Invalid proposedAction for ${type}: ${result.error.issues.map((i) => `${i.path.join('.') || 'action'} ${i.message}`).join('; ')}`,
    );
  }
}

/** Who hears of a new suggestion: a volunteer suggestion goes to the contributing organization's coordinators; the
 * rest to the reviewer organization's lead coordinators, or the system admins when there is none. */
function reviewers(r: RecommendationView) {
  if (!r.reviewerOrganizationId) return recipients.systemAdmins;
  return r.type === RecommendationType.VOLUNTEER_MATCH
    ? recipients.coordinators(r.reviewerOrganizationId)
    : recipients.roles(r.reviewerOrganizationId, 'LEAD_COORDINATOR');
}

function toCreate(
  dto: CreateRecommendationDto,
  extra: Partial<Prisma.AgentRecommendationUncheckedCreateInput>,
): Prisma.AgentRecommendationUncheckedCreateInput {
  return {
    type: dto.type,
    eventId: dto.eventId ?? null,
    itemId: dto.itemId ?? null,
    reviewerOrganizationId: dto.reviewerOrganizationId ?? null,
    ruleVersion: dto.ruleVersion,
    safeInputSnapshot: dto.safeInputSnapshot as Prisma.InputJsonValue,
    proposedAction: dto.proposedAction as Prisma.InputJsonValue,
    scoreBreakdown: (dto.scoreBreakdown ?? undefined) as
      Prisma.InputJsonValue | undefined,
    explanation: dto.explanation,
    inputHash: dto.inputHash ?? null,
    subjectKey: dto.subjectKey ?? null,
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
    scoreBreakdown:
      (r.scoreBreakdown as Record<string, unknown> | null) ?? null,
    safeInputSnapshot: r.safeInputSnapshot as Record<string, unknown>,
    explanation: r.explanation,
    staleReason: r.staleReason,
    createdAt: r.createdAt.toISOString(),
    subject: {
      eventTitle: r.event?.title ?? null,
      itemDescription: r.item?.description ?? null,
      requestTitle: r.item?.request.title ?? null,
    },
    decision: r.decision
      ? {
          outcome: r.decision.outcome,
          reason: r.decision.reason,
          reviewerId: r.decision.reviewerId,
          decidedAt: r.decision.decidedAt.toISOString(),
          execution: r.decision.execution
            ? {
                status: r.decision.execution.status,
                outcomeRef: r.decision.execution.outcomeRef,
              }
            : null,
        }
      : null,
  };
}

function toUrgencyList(
  rows: Awaited<ReturnType<AgentRepository['latestUrgency']>>,
): UrgencyListDto {
  const items = rows.map((r) => ({
    requestId: r.requestId,
    requestTitle: r.request.title,
    requestStatus: r.request.status,
    score: Number(r.overrideScore ?? r.score),
    agentScore: Number(r.score),
    overrideScore: r.overrideScore === null ? null : Number(r.overrideScore),
    overrideReason: r.overrideReason,
    ruleVersion: r.ruleVersion,
    breakdown: r.scoreBreakdown as Record<string, unknown>,
    explanation: r.explanation,
    assessedAt: r.assessedAt.toISOString(),
  }));
  return { items: items.sort((a, b) => b.score - a.score) };
}
