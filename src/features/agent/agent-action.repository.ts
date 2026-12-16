import { TransactionHost } from '@nestjs-cls/transactional';
import type { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma';
import { Injectable } from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client.js';
import {
  MembershipStatus,
  PendingActionStatus,
  PlatformRole,
  RecommendationStatus,
} from '../../generated/prisma/enums.js';
import type { PrismaService } from '../../prisma/prisma.service.js';

/** The newest approved actions read for one history; older ones than this are left out (see the service). */
export const ACTION_WINDOW = 2000;

/** An approved action without its card or its body: enough to place it in a history. */
const actionRow = {
  id: true,
  accountId: true,
  method: true,
  path: true,
  status: true,
  createdAt: true,
  decidedAt: true,
  consumedAt: true,
  thread: { select: { title: true } },
} satisfies Prisma.PendingActionSelect;

export type ActionRow = Prisma.PendingActionGetPayload<{
  select: typeof actionRow;
}>;

/** An approved suggestion that executed something, with what its history row says. */
const suggestionRow = {
  id: true,
  type: true,
  eventId: true,
  proposedAction: true,
  item: {
    select: {
      description: true,
      unit: true,
      request: { select: { title: true } },
    },
  },
  decision: {
    select: {
      reviewerId: true,
      decidedAt: true,
      reason: true,
      execution: {
        select: {
          status: true,
          assignment: {
            select: {
              commitment: { select: { mission: { select: { id: true } } } },
            },
          },
        },
      },
    },
  },
} satisfies Prisma.AgentRecommendationSelect;

export type SuggestionRow = Prisma.AgentRecommendationGetPayload<{
  select: typeof suggestionRow;
}>;

/** A request item's event, through its request. */
const itemEvent = {
  select: { request: { select: { eventId: true } } },
} satisfies Prisma.RequestItemDefaultArgs;

/**
 * Reads for the agent's action history (2026-12-16). Read-only: approved copilot actions (PendingAction), approved
 * suggestions that executed, and the records that say which organization and event each belongs to.
 */
@Injectable()
export class AgentActionRepository {
  constructor(
    private readonly txHost: TransactionHost<
      TransactionalAdapterPrisma<PrismaService>
    >,
  ) {}

  activeMembership(accountId: string) {
    return this.txHost.tx.organizationMembership.findFirst({
      where: { accountId, status: MembershipStatus.ACTIVE },
      select: { organizationId: true, role: true },
    });
  }

  /** Everyone who is or was in the organization, with when: an action counts only if approved while a member. */
  memberships(organizationId: string) {
    return this.txHost.tx.organizationMembership.findMany({
      where: { organizationId },
      select: { accountId: true, joinedAt: true, endedAt: true },
    });
  }

  async systemAdminIds(): Promise<string[]> {
    const rows = await this.txHost.tx.account.findMany({
      where: { platformRole: PlatformRole.SYSTEM_ADMIN },
      select: { id: true },
    });
    return rows.map((row) => row.id);
  }

  /**
   * Approved actions that ran, failed, or were withdrawn after approval, newest first. Left out: a card still
   * waiting, one the user cancelled (a cancelled action in the nudge thread was approved first, then withdrawn),
   * and an approved one that may still run.
   */
  approvedActions(
    scope: Prisma.PendingActionWhereInput,
    nudgeThreadTitle: string,
  ): Promise<ActionRow[]> {
    const now = new Date();
    return this.txHost.tx.pendingAction.findMany({
      where: {
        AND: [
          scope,
          {
            OR: [
              {
                status: {
                  in: [
                    PendingActionStatus.EXECUTED,
                    PendingActionStatus.FAILED,
                  ],
                },
              },
              {
                status: PendingActionStatus.CONFIRMED,
                OR: [{ consumedAt: { not: null } }, { expiresAt: { lt: now } }],
              },
              {
                status: PendingActionStatus.CANCELLED,
                thread: { title: nudgeThreadTitle },
              },
            ],
          },
        ],
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: ACTION_WINDOW,
      select: actionRow,
    });
  }

  /** Among these actions, those whose stored body asks on an organization's behalf. */
  async onBehalfOfOrganization(ids: string[]): Promise<Set<string>> {
    if (!ids.length) return new Set();
    const rows = await this.txHost.tx.pendingAction.findMany({
      where: {
        id: { in: ids },
        body: { path: ['asOrganization'], equals: true },
      },
      select: { id: true },
    });
    return new Set(rows.map((row) => row.id));
  }

  /** The cards as their approvers saw them. */
  summaries(ids: string[]) {
    return this.txHost.tx.pendingAction.findMany({
      where: { id: { in: ids } },
      select: { id: true, tool: true, summary: true },
    });
  }

  executedSuggestions(
    reviewerOrganizationId: string | null,
  ): Promise<SuggestionRow[]> {
    return this.txHost.tx.agentRecommendation.findMany({
      where: {
        reviewerOrganizationId,
        status: RecommendationStatus.APPROVED,
        decision: { execution: { isNot: null } },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: ACTION_WINDOW,
      select: suggestionRow,
    });
  }

  requests(ids: string[]) {
    return this.txHost.tx.aidRequest.findMany({
      where: { id: { in: ids } },
      select: { id: true, eventId: true, requestingOrganizationId: true },
    });
  }

  participations(ids: string[]) {
    return this.txHost.tx.eventParticipation.findMany({
      where: { id: { in: ids } },
      select: { id: true, eventId: true },
    });
  }

  assignments(ids: string[]) {
    return this.txHost.tx.eventAssignment.findMany({
      where: { id: { in: ids } },
      select: { id: true, item: itemEvent },
    });
  }

  missions(ids: string[]) {
    return this.txHost.tx.mission.findMany({
      where: { id: { in: ids } },
      select: { id: true, commitment: { select: { item: itemEvent } } },
    });
  }

  offers(ids: string[]) {
    return this.txHost.tx.volunteerAssignment.findMany({
      where: { id: { in: ids } },
      select: {
        id: true,
        missionId: true,
        mission: { select: { commitment: { select: { item: itemEvent } } } },
      },
    });
  }

  recommendations(ids: string[]) {
    return this.txHost.tx.agentRecommendation.findMany({
      where: { id: { in: ids } },
      select: {
        id: true,
        eventId: true,
        reviewerOrganizationId: true,
        decision: { select: { execution: { select: { id: true } } } },
      },
    });
  }

  /**
   * What the writes made under these actions logged: every entry of such a request carries the action's id as its
   * correlation id, so an action leads to the event, request or mission it made.
   */
  logged(correlationIds: string[], actions: string[]) {
    return this.txHost.tx.activityLog.findMany({
      where: { correlationId: { in: correlationIds }, action: { in: actions } },
      select: {
        correlationId: true,
        action: true,
        subjectId: true,
        safeAfter: true,
      },
    });
  }

  events(ids: string[]) {
    return this.txHost.tx.event.findMany({
      where: { id: { in: ids } },
      select: { id: true, title: true },
    });
  }

  accounts(ids: string[]) {
    return this.txHost.tx.account.findMany({
      where: { id: { in: ids } },
      select: { id: true, displayName: true, avatarKey: true },
    });
  }

  missionSubjects(ids: string[]) {
    return this.txHost.tx.mission.findMany({
      where: { id: { in: ids } },
      select: {
        id: true,
        commitment: {
          select: {
            item: {
              select: {
                description: true,
                request: { select: { title: true } },
              },
            },
          },
        },
      },
    });
  }
}
