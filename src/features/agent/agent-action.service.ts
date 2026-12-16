import {
  BadRequestException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { z } from 'zod';
import type { Prisma } from '../../generated/prisma/client.js';
import {
  ExecutionStatus,
  MembershipRole,
  PendingActionStatus,
  RecommendationType,
} from '../../generated/prisma/enums.js';
import type { AuthenticatedSession } from '../auth/session/session.types.js';
import { NUDGE_THREAD_TITLE } from '../copilot/copilot.service.js';
import { roleAllows } from '../organization/membership/membership.roles.js';
import { StorageService } from '../storage/storage.service.js';
import {
  type ActionRow,
  AgentActionRepository,
  type SuggestionRow,
} from './agent-action.repository.js';
import {
  type ActionRoute,
  approvesSuggestion,
  readActionRoute,
} from './agent-action.routes.js';
import type {
  AgentActionDto,
  AgentActionOutcome,
  AgentActionSource,
  ListAgentActionsQueryDto,
  ListAgentActionsResponseDto,
} from './dto/agent-action.dto.js';
import {
  resourceMatchActionSchema,
  volunteerMatchActionSchema,
} from './dto/agent.dto.js';

/** Who reads an organization's history: the roles that approve such changes, and the org admin. */
const HISTORY_ROLES: MembershipRole[] = [
  MembershipRole.LEAD_COORDINATOR,
  MembershipRole.COORDINATOR,
];

const FIELDS_MAX = 12;

/** The card an approver saw, as the copilot and the nudges store it. */
const summarySchema = z.object({
  title: z.string().min(1),
  fields: z
    .array(z.object({ label: z.string(), value: z.string() }))
    .default([]),
});

type Scope =
  | { kind: 'admin'; adminIds: Set<string> }
  | {
      kind: 'organization';
      organizationId: string;
      memberships: {
        accountId: string;
        joinedAt: Date;
        endedAt: Date | null;
      }[];
    };

type Record_ = NonNullable<AgentActionDto['record']>;

/** One history row before its names are looked up. */
type Entry = {
  id: string;
  source: AgentActionSource;
  outcome: AgentActionOutcome;
  eventId: string | null;
  approvedById: string;
  approvedAt: Date;
  record: Record_ | null;
  action?: { row: ActionRow; route: ActionRoute };
  suggestion?: SuggestionRow;
};

/**
 * What the agent did after someone approved it (2026-12-16): approved copilot actions (a nudge tap or a chat
 * card) and approved suggestions that executed, as one history for the caller's organization, or for the system
 * admin. Read-only. Nothing here is stored: whose history an action is in, and its event, are read from the call
 * the approver confirmed and the records it names (see agent-action.routes.ts).
 */
@Injectable()
export class AgentActionService {
  constructor(
    private readonly repository: AgentActionRepository,
    private readonly storage: StorageService,
  ) {}

  async list(
    auth: AuthenticatedSession,
    query: ListAgentActionsQueryDto,
  ): Promise<ListAgentActionsResponseDto> {
    if (query.eventId && query.general)
      throw new BadRequestException(
        'Ask for one event or for General, not both',
      );
    const scope = await this.scope(auth);
    const [actions, suggestions] = await Promise.all([
      this.actionEntries(scope),
      this.suggestionEntries(scope),
    ]);
    const entries = [...actions, ...suggestions]
      .filter((entry) => !query.source || entry.source === query.source)
      .sort(
        (a, b) =>
          b.approvedAt.getTime() - a.approvedAt.getTime() ||
          b.id.localeCompare(a.id),
      );

    // Groups are counted before the event filter, so the filter can offer every event that has history.
    const counts = new Map<string | null, number>();
    for (const entry of entries)
      counts.set(entry.eventId, (counts.get(entry.eventId) ?? 0) + 1);

    const shown = entries.filter((entry) =>
      query.eventId
        ? entry.eventId === query.eventId
        : !query.general || entry.eventId === null,
    );
    const page = shown.slice(query.offset, query.offset + query.limit);

    const eventIds = [...counts.keys()].filter((id): id is string => !!id);
    const titles = new Map(
      (await this.repository.events(eventIds)).map((e) => [e.id, e.title]),
    );
    const event = (id: string | null) =>
      id && titles.has(id) ? { id, title: titles.get(id)! } : null;

    return {
      items: await this.present(page, event),
      total: shown.length,
      limit: query.limit,
      offset: query.offset,
      groups: [...counts].map(([id, count]) => ({ event: event(id), count })),
    };
  }

  /**
   * An organization's coordinators, lead coordinators and admins read their organization's history. The system
   * admin reads the platform's own: what system admins approved. An admin's role is technical and moderating, so
   * it does not open the organizations' operational histories.
   */
  private async scope(auth: AuthenticatedSession): Promise<Scope> {
    if (auth.platformRole === 'SYSTEM_ADMIN')
      return {
        kind: 'admin',
        adminIds: new Set(await this.repository.systemAdminIds()),
      };
    const membership = await this.repository.activeMembership(auth.accountId);
    if (!membership || !roleAllows(membership.role, HISTORY_ROLES))
      throw new ForbiddenException(
        "The agent's history is for an organization's coordinators and admins",
      );
    return {
      kind: 'organization',
      organizationId: membership.organizationId,
      memberships: await this.repository.memberships(membership.organizationId),
    };
  }

  private async actionEntries(scope: Scope): Promise<Entry[]> {
    const where: Prisma.PendingActionWhereInput =
      scope.kind === 'admin'
        ? { accountId: { in: [...scope.adminIds] } }
        : {
            OR: [
              {
                path: { startsWith: `/organizations/${scope.organizationId}/` },
              },
              {
                accountId: { in: scope.memberships.map((m) => m.accountId) },
              },
            ],
          };
    const rows = await this.repository.approvedActions(
      where,
      NUDGE_THREAD_TITLE,
    );
    const routed = rows.flatMap((row) => {
      const route = readActionRoute(row.method, row.path);
      return route ? [{ row, route }] : [];
    });

    const subjectIds = (kind: NonNullable<ActionRoute['subject']>['kind']) => [
      ...new Set(
        routed.flatMap(({ route }) =>
          route.subject?.kind === kind && route.subject.id
            ? [route.subject.id]
            : [],
        ),
      ),
    ];
    const createdEventIds = routed
      .filter(({ route }) => route.subject?.kind === 'created-event')
      .map(({ row }) => row.id);
    const [
      requests,
      participations,
      assignments,
      missions,
      offers,
      recommendations,
      onBehalf,
      createdEvents,
    ] = await Promise.all([
      this.repository.requests(subjectIds('request')),
      this.repository.participations(subjectIds('participation')),
      this.repository.assignments(subjectIds('assignment')),
      this.repository.missions(subjectIds('mission')),
      this.repository.offers(subjectIds('offer')),
      this.repository.recommendations(subjectIds('recommendation')),
      this.repository.onBehalfOfOrganization(
        routed
          .filter(({ route }) => route.owner === 'as-organization')
          .map(({ row }) => row.id),
      ),
      this.repository.logged(createdEventIds, ['EVENT_CREATED']),
    ]);
    const request = new Map(requests.map((r) => [r.id, r]));
    const recommendation = new Map(recommendations.map((r) => [r.id, r]));
    const offer = new Map(offers.map((o) => [o.id, o]));
    const eventOf = new Map<string, string | null>([
      ...requests.map((r) => [r.id, r.eventId] as const),
      ...participations.map((p) => [p.id, p.eventId] as const),
      ...assignments.map((a) => [a.id, a.item.request.eventId] as const),
      ...missions.map(
        (m) => [m.id, m.commitment.item.request.eventId] as const,
      ),
      ...offers.map(
        (o) => [o.id, o.mission.commitment.item.request.eventId] as const,
      ),
      ...recommendations.map((r) => [r.id, r.eventId] as const),
    ]);
    const createdEvent = new Map(
      createdEvents.map((log) => [log.correlationId, log.subjectId]),
    );

    const entries: Entry[] = [];
    for (const { row, route } of routed) {
      const approvedAt = row.decidedAt ?? row.createdAt;
      const subject = route.subject;
      if (
        !this.owns(scope, row, route, approvedAt, {
          request,
          recommendation,
          onBehalf,
        })
      )
        continue;
      // A suggestion approved in chat that executed is told once, by the suggestion's own row.
      if (
        approvesSuggestion(row.method, row.path) &&
        row.status === PendingActionStatus.EXECUTED &&
        recommendation.get(subject?.id ?? '')?.decision?.execution
      )
        continue;

      const outcome = actionOutcome(row);
      const eventId = !subject
        ? null
        : subject.kind === 'event'
          ? subject.id
          : subject.kind === 'created-event'
            ? (createdEvent.get(row.id) ?? null)
            : (eventOf.get(subject.id ?? '') ?? null);
      // The record an action names is linked only when the action went through.
      let record: Record_ | null = null;
      if (outcome === 'DONE' && subject?.id) {
        if (subject.kind === 'mission')
          record = { kind: 'MISSION', id: subject.id, eventId };
        else if (subject.kind === 'offer' && offer.has(subject.id))
          record = {
            kind: 'MISSION',
            id: offer.get(subject.id)!.missionId,
            eventId,
          };
        else if (subject.kind === 'request' && request.has(subject.id))
          record = {
            kind: eventId ? 'REQUEST' : 'APPEAL',
            id: subject.id,
            eventId,
          };
      }
      entries.push({
        id: row.id,
        source: row.thread.title === NUDGE_THREAD_TITLE ? 'NUDGE' : 'CHAT',
        outcome,
        eventId,
        approvedById: row.accountId,
        approvedAt,
        record,
        action: { row, route },
      });
    }
    return entries;
  }

  /** Whether this action belongs in the scope's history (see ActionOwner). */
  private owns(
    scope: Scope,
    row: ActionRow,
    route: ActionRoute,
    approvedAt: Date,
    known: {
      request: Map<string, { requestingOrganizationId: string | null }>;
      recommendation: Map<string, { reviewerOrganizationId: string | null }>;
      onBehalf: Set<string>;
    },
  ): boolean {
    const subjectId = route.subject?.id ?? '';
    if (scope.kind === 'admin') {
      if (!scope.adminIds.has(row.accountId)) return false;
      if (route.owner === 'admin' || route.owner === 'actor') return true;
      return (
        route.owner === 'recommendation' &&
        known.recommendation.get(subjectId)?.reviewerOrganizationId === null
      );
    }
    const wasMember = scope.memberships.some(
      (m) =>
        m.accountId === row.accountId &&
        m.joinedAt <= approvedAt &&
        (!m.endedAt || approvedAt <= m.endedAt),
    );
    switch (route.owner) {
      case 'path':
        return route.organizationId === scope.organizationId;
      case 'actor':
        return wasMember;
      case 'as-organization':
        return wasMember && known.onBehalf.has(row.id);
      case 'request':
        return (
          known.request.get(subjectId)?.requestingOrganizationId ===
          scope.organizationId
        );
      case 'recommendation':
        return (
          known.recommendation.get(subjectId)?.reviewerOrganizationId ===
          scope.organizationId
        );
      case 'admin':
        return false;
    }
  }

  private async suggestionEntries(scope: Scope): Promise<Entry[]> {
    const rows = await this.repository.executedSuggestions(
      scope.kind === 'admin' ? null : scope.organizationId,
    );
    return rows.flatMap((row): Entry[] => {
      const decision = row.decision;
      if (!decision?.execution) return [];
      const outcome: AgentActionOutcome =
        decision.execution.status === ExecutionStatus.SUCCEEDED
          ? 'DONE'
          : decision.execution.status === ExecutionStatus.FAILED
            ? 'FAILED'
            : 'NOT_RUN';
      const volunteers = volunteerMatchActionSchema.safeParse(
        row.proposedAction,
      );
      const missionId =
        row.type === RecommendationType.VOLUNTEER_MATCH && volunteers.success
          ? volunteers.data.missionId
          : (decision.execution.assignment?.commitment?.mission?.id ?? null);
      return [
        {
          id: row.id,
          source: 'SUGGESTION',
          outcome,
          eventId: row.eventId,
          approvedById: decision.reviewerId,
          approvedAt: decision.decidedAt,
          record:
            outcome === 'DONE' && missionId
              ? { kind: 'MISSION', id: missionId, eventId: row.eventId }
              : null,
          suggestion: row,
        },
      ];
    });
  }

  /** The page's rows with their names: the card each approver saw, who they are, and the record each made. */
  private async present(
    page: Entry[],
    event: (id: string | null) => AgentActionDto['event'],
  ): Promise<AgentActionDto[]> {
    const actionIds = page.filter((e) => e.action).map((e) => e.id);
    const volunteerMissions = page.flatMap((e) => {
      const parsed = volunteerMatchActionSchema.safeParse(
        e.suggestion?.proposedAction,
      );
      return e.suggestion?.type === RecommendationType.VOLUNTEER_MATCH &&
        parsed.success
        ? [parsed.data.missionId]
        : [];
    });
    const [summaries, accounts, logged, missions] = await Promise.all([
      this.repository.summaries(actionIds),
      this.repository.accounts([...new Set(page.map((e) => e.approvedById))]),
      // What a carried-out call made: the mission of a commitment, or the new request.
      this.repository.logged(
        page
          .filter(
            (e) =>
              e.outcome === 'DONE' &&
              !e.record &&
              (e.action?.route.createsRequest ||
                e.action?.route.mayCreateMission),
          )
          .map((e) => e.id),
        ['ASSIGNMENT_ACCEPTED', 'AID_REQUEST_CREATED'],
      ),
      this.repository.missionSubjects(volunteerMissions),
    ]);
    const summary = new Map(summaries.map((s) => [s.id, s]));
    const account = new Map(accounts.map((a) => [a.id, a]));
    const mission = new Map(missions.map((m) => [m.id, m]));
    const made = new Map<string, Record_>();
    for (const log of logged) {
      if (!log.correlationId || made.has(log.correlationId)) continue;
      const after = z.object({ missionId: z.uuid() }).safeParse(log.safeAfter);
      if (log.action === 'ASSIGNMENT_ACCEPTED' && after.success)
        made.set(log.correlationId, {
          kind: 'MISSION',
          id: after.data.missionId,
          eventId: null,
        });
      else if (log.action === 'AID_REQUEST_CREATED')
        made.set(log.correlationId, {
          kind: 'REQUEST',
          id: log.subjectId,
          eventId: null,
        });
    }

    return page.map((entry) => {
      const approver = account.get(entry.approvedById);
      const card = entry.suggestion
        ? suggestionCard(entry.suggestion, mission)
        : actionCard(summary.get(entry.id));
      const logged_ = made.get(entry.id);
      const record =
        entry.record ??
        (logged_
          ? {
              ...logged_,
              kind:
                logged_.kind === 'REQUEST' && !entry.eventId
                  ? ('APPEAL' as const)
                  : logged_.kind,
              eventId: entry.eventId,
            }
          : null);
      return {
        id: entry.id,
        source: entry.source,
        outcome: entry.outcome,
        title: card.title,
        fields: card.fields.slice(0, FIELDS_MAX),
        event: event(entry.eventId),
        approvedBy: {
          id: entry.approvedById,
          displayName: approver?.displayName ?? 'Unknown',
          avatarUrl: this.storage.mediaUrl(approver?.avatarKey ?? null),
        },
        approvedAt: entry.approvedAt.toISOString(),
        record,
      };
    });
  }
}

type Card = Pick<AgentActionDto, 'title' | 'fields'>;

function actionOutcome(row: ActionRow): AgentActionOutcome {
  if (row.status === PendingActionStatus.EXECUTED) return 'DONE';
  if (row.status === PendingActionStatus.FAILED) return 'FAILED';
  // Still CONFIRMED but used: the call was made and nobody reported how it went.
  if (row.status === PendingActionStatus.CONFIRMED && row.consumedAt)
    return 'UNKNOWN';
  return 'NOT_RUN';
}

/** The stored card. Its body and path are never shown: only what the approver was shown. */
function actionCard(
  stored: { tool: string; summary: Prisma.JsonValue } | undefined,
): Card {
  const parsed = summarySchema.safeParse(stored?.summary);
  if (parsed.success) return parsed.data;
  return {
    title: (stored?.tool ?? 'A change').replaceAll('_', ' '),
    fields: [],
  };
}

/** A suggestion has no card, so its row is worded here from what it proposed and what it was about. */
function suggestionCard(
  row: SuggestionRow,
  missions: Map<
    string,
    {
      commitment: {
        item: { description: string; request: { title: string } };
      };
    }
  >,
): Card {
  const fields: Card['fields'] = [];
  const add = (label: string, value: string | null | undefined) => {
    if (value) fields.push({ label, value });
  };
  let title = 'Approve a suggestion';
  const stock = resourceMatchActionSchema.safeParse(row.proposedAction);
  const volunteers = volunteerMatchActionSchema.safeParse(row.proposedAction);
  if (row.type === RecommendationType.RESOURCE_MATCH && stock.success) {
    const { portions } = stock.data;
    const total = portions.reduce((sum, p) => sum + Number(p.quantity), 0);
    title = 'Propose stock for a request item';
    add('Request', row.item?.request.title);
    add('Item', row.item?.description);
    add(
      'Proposed',
      `${trim(total)}${row.item ? ` ${row.item.unit}` : ''} in ${count(portions.length, 'portion')}`,
    );
  } else if (
    row.type === RecommendationType.VOLUNTEER_MATCH &&
    volunteers.success
  ) {
    const item = missions.get(volunteers.data.missionId)?.commitment.item;
    title = 'Offer a mission to volunteers';
    add('Mission', item && `${item.description} for ${item.request.title}`);
    add('Offered to', count(volunteers.data.membershipIds.length, 'volunteer'));
  }
  add('Reason given', row.decision?.reason);
  return { title, fields };
}

const trim = (n: number) => String(Math.round(n * 1000) / 1000);
const count = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
