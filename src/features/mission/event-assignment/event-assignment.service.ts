import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Transactional } from '@nestjs-cls/transactional';
import { Prisma } from '../../../generated/prisma/client.js';
import {
  EventAssignmentStatus,
  EventStatus,
  ItemType,
  ParticipationStatus,
  RequestItemStatus,
  StockContributionStatus,
} from '../../../generated/prisma/enums.js';
import { DomainEventService } from '../../domain-event/domain-event.service.js';
import { NoticeContext } from '../../notification/notice-context.js';
import { MembershipService } from '../../organization/membership/membership.service.js';
import type { AuthenticatedSession } from '../../auth/session/session.types.js';
import type { NotifySpecInput } from '../../notification/notification.service.js';
import { recipients } from '../../notification/recipients.js';
import type { ActiveMembership } from '../../organization/membership/membership.types.js';
import { StorageService } from '../../storage/storage.service.js';
import type {
  EventAssignmentResponseDto,
  ListEventAssignmentsQueryDto,
  ListEventAssignmentsResponseDto,
} from './dto/event-assignment-response.dto.js';
import type { ProposeEventAssignmentDto } from './dto/propose-event-assignment.dto.js';
import { toEventAssignmentResponse } from './event-assignment.mappers.js';
import {
  EventAssignmentRepository,
  type EventAssignmentView,
} from './event-assignment.repository.js';
import { eventOf } from '../../request/request-event.js';

@Injectable()
export class EventAssignmentService {
  constructor(
    private readonly repository: EventAssignmentRepository,
    private readonly domainEvents: DomainEventService,
    private readonly storageService: StorageService,
    private readonly notices: NoticeContext,
    private readonly membershipService: MembershipService,
  ) {}

  /**
   * The lead organization, through any of its LEAD_COORDINATORs or COORDINATORs (checked by @OrgRoles; 2026-12-14), proposes part of one organization's
   * declared stock for one request item. Nothing is reserved yet: accept re-checks the quantities.
   *
   * An organization never proposes to itself (2026-12-14): its own stock is committed at once, and the mission
   * created, as if it had proposed and accepted in one step. A participating organization that is not the lead may do
   * only that (2026-12-14): commit its own stock; proposing another organization's stock stays the lead's.
   */
  @Transactional()
  async propose(
    actor: ActiveMembership,
    eventId: string,
    dto: ProposeEventAssignmentDto,
  ): Promise<EventAssignmentResponseDto> {
    const event = await this.repository.findEventLead(eventId);
    if (!event) throw new NotFoundException('Event not found');
    const lead = event.leadOrganizationId === actor.organizationId;
    if (
      !lead &&
      !(await this.repository.takesPart(eventId, actor.organizationId))
    )
      throw new ForbiddenException(
        'Only organizations taking part in this event can allocate to it',
      );
    if (event.status !== EventStatus.ACTIVE)
      throw new ConflictException('This event is not active');

    const contribution = await this.repository.findContribution(
      dto.stockContributionId,
    );
    if (!contribution || contribution.eventId !== eventId)
      throw new BadRequestException('Stock not found in this event');
    if (!lead && contribution.ownerOrganizationId !== actor.organizationId)
      throw new ForbiddenException(
        "Only the event's lead organization can propose another organization's stock",
      );
    if (
      contribution.status !== StockContributionStatus.ACTIVE ||
      contribution.participationStatus !== ParticipationStatus.ACTIVE
    ) {
      throw new BadRequestException(
        'This stock is no longer available to the event',
      );
    }

    const item = await this.repository.findItem(dto.itemId);
    if (!item || item.eventId !== eventId)
      throw new BadRequestException('Request item not found in this event');
    if (item.type === ItemType.FUNDS)
      throw new BadRequestException(
        'Funds items are donated, not allocated stock',
      );
    if (item.status !== RequestItemStatus.OPEN)
      throw new BadRequestException('This request item is no longer open');
    if (item.categoryId !== contribution.categoryId)
      throw new BadRequestException(
        "The stock's category does not match the item",
      );
    if (item.unit !== contribution.unit)
      throw new BadRequestException("The stock's unit does not match the item");

    // Exact decimals: floating point would wrongly refuse a proposal that fills the need exactly.
    await this.repository.lockItem(item.id);
    const quantity = new Prisma.Decimal(dto.quantity);
    const unreserved = item.targetQuantity.minus(
      await this.repository.reservedForItem(item.id),
    );
    if (quantity.gt(unreserved))
      throw new ConflictException('More than the item still needs');
    if (quantity.gt(contribution.remainingQuantity))
      throw new ConflictException('More than the stock has left');

    const own = contribution.ownerOrganizationId === actor.organizationId;
    const assignment = await this.repository.createAssignment({
      stockContributionId: contribution.id,
      itemId: item.id,
      proposedById: actor.accountId,
      quantity: dto.quantity,
    });

    await this.domainEvents.emit({
      log: {
        action: 'ASSIGNMENT_PROPOSED',
        actorId: actor.accountId,
        subjectType: 'EventAssignment',
        subjectId: assignment.id,
        safeAfter: {
          stockContributionId: contribution.id,
          itemId: item.id,
          quantity: dto.quantity,
          status: 'PROPOSED',
        },
      },
      // Its own stock has no one else to ask.
      notify: own
        ? []
        : [await this.toOwner('ASSIGNMENT_PROPOSED', assignment.id)],
    });

    if (!own)
      return toEventAssignmentResponse(assignment, this.storageService.media);

    // The item is locked and checked above; lock the stock too and check it again, as accept does.
    await this.repository.lockContribution(contribution.id);
    const locked = await this.repository.findContribution(contribution.id);
    if (!locked || quantity.gt(locked.remainingQuantity))
      throw new ConflictException('More than the stock has left');
    const created = await this.repository.accept({
      assignmentId: assignment.id,
      deciderId: actor.accountId,
      itemId: item.id,
      stockContributionId: contribution.id,
      contributorOrganizationId: actor.organizationId,
      quantity,
    });
    if (!created)
      throw new ConflictException('Not enough of this stock is left');

    await this.domainEvents.emit({
      log: {
        action: 'ASSIGNMENT_ACCEPTED',
        actorId: actor.accountId,
        subjectType: 'EventAssignment',
        subjectId: assignment.id,
        correlationId: randomUUID(),
        safeBefore: { status: 'PROPOSED' },
        safeAfter: {
          status: 'OWNER_ACCEPTED',
          commitmentId: created.commitmentId,
          missionId: created.missionId,
          quantity: dto.quantity,
        },
      },
      // The lead acting needs no notice; a participant committing its own stock tells the lead too.
      notify: [
        await this.accepted(assignment.id, created.missionId, {
          toLead: !lead,
        }),
      ],
    });

    return this.view(assignment.id);
  }

  /** The lead takes back a proposal the owner hasn't decided yet. */
  @Transactional()
  async withdraw(
    actor: ActiveMembership,
    eventId: string,
    assignmentId: string,
  ): Promise<EventAssignmentResponseDto> {
    await this.requireActiveLead(actor, eventId);
    const assignment = await this.repository.findAssignment(assignmentId);
    if (!assignment || assignment.item.request.eventId !== eventId)
      throw new NotFoundException('Assignment not found');
    if (!(await this.repository.withdrawIfProposed(assignmentId)))
      throw new ConflictException(
        'This proposal was already decided or withdrawn',
      );

    await this.domainEvents.emit({
      log: {
        action: 'ASSIGNMENT_WITHDRAWN',
        actorId: actor.accountId,
        subjectType: 'EventAssignment',
        subjectId: assignmentId,
        safeBefore: { status: 'PROPOSED' },
        safeAfter: { status: 'CANCELLED' },
      },
      notify: [await this.toOwner('ASSIGNMENT_WITHDRAWN', assignmentId)],
    });

    return this.view(assignmentId);
  }

  /** Every proposal the lead organization made in the event; any of its active members may look. */
  /**
   * Every member of an organization taking part reads the event's allocations (2026-12-14): the Workdesk shows them
   * to all; only the lead's coordinators propose or withdraw.
   */
  async listForEvent(
    actor: ActiveMembership,
    eventId: string,
    query: ListEventAssignmentsQueryDto,
  ): Promise<ListEventAssignmentsResponseDto> {
    const event = await this.repository.findEventLead(eventId);
    if (!event) throw new NotFoundException('Event not found');
    if (!(await this.repository.takesPart(eventId, actor.organizationId)))
      throw new ForbiddenException(
        'Only organizations taking part in this event can see its allocations',
      );

    const { items, total } = await this.repository.findManyForEvent(
      eventId,
      [query.status ?? EventAssignmentStatus.PROPOSED],
      query,
    );
    return this.page(items, total, query);
  }

  /** Proposals for the organization's own stock; @OrgRoles has already checked the caller belongs to it. */
  async listForOwner(
    organizationId: string,
    query: ListEventAssignmentsQueryDto,
  ): Promise<ListEventAssignmentsResponseDto> {
    const { items, total } = await this.repository.findManyForOwner(
      organizationId,
      [query.status ?? EventAssignmentStatus.PROPOSED],
      query,
    );
    return this.page(items, total, query);
  }

  /**
   * The stock owner (any LEAD_COORDINATOR or COORDINATOR, checked by @OrgRoles) accepts: one commitment
   * and its mission are created and the stock leaves the contribution. Locks the item, then the stock, and
   * re-checks both, so two acceptances can never take more than the item needs or the stock has.
   */
  @Transactional()
  async accept(
    actor: ActiveMembership,
    assignmentId: string,
  ): Promise<EventAssignmentResponseDto> {
    const assignment = await this.findOwnProposal(actor, assignmentId);

    const event = await this.repository.findEventLead(
      assignment.stockContribution.participation.eventId,
    );
    if (event?.status !== EventStatus.ACTIVE)
      throw new ConflictException('This event is not active');

    await this.repository.lockItem(assignment.itemId);
    await this.repository.lockContribution(assignment.stockContributionId);

    const item = await this.repository.findItem(assignment.itemId);
    if (item?.status !== RequestItemStatus.OPEN)
      throw new ConflictException('This request item is no longer open');
    const contribution = await this.repository.findContribution(
      assignment.stockContributionId,
    );
    if (
      contribution?.status !== StockContributionStatus.ACTIVE ||
      contribution.participationStatus !== ParticipationStatus.ACTIVE
    ) {
      throw new ConflictException(
        'This stock is no longer available to the event',
      );
    }
    const unreserved = item.targetQuantity.minus(
      await this.repository.reservedForItem(item.id),
    );
    if (assignment.quantity.gt(unreserved))
      throw new ConflictException('The item no longer needs this much');
    if (assignment.quantity.gt(contribution.remainingQuantity))
      throw new ConflictException('Not enough of this stock is left');

    const created = await this.repository.accept({
      assignmentId,
      deciderId: actor.accountId,
      itemId: item.id,
      stockContributionId: contribution.id,
      contributorOrganizationId: actor.organizationId,
      quantity: assignment.quantity,
    });
    // Throwing rolls back whatever accept already wrote.
    if (!created)
      throw new ConflictException(
        'This proposal was already decided, or not enough stock is left',
      );

    await this.domainEvents.emit({
      log: {
        action: 'ASSIGNMENT_ACCEPTED',
        actorId: actor.accountId,
        subjectType: 'EventAssignment',
        subjectId: assignmentId,
        correlationId: randomUUID(),
        safeBefore: { status: 'PROPOSED' },
        safeAfter: {
          status: 'OWNER_ACCEPTED',
          commitmentId: created.commitmentId,
          missionId: created.missionId,
          quantity: assignment.quantity.toString(),
        },
      },
      notify: [
        await this.accepted(assignmentId, created.missionId, { toLead: true }),
      ],
    });

    return this.view(assignmentId);
  }

  /** The stock owner declines; the stock stays declared to the event. */
  @Transactional()
  async reject(
    actor: ActiveMembership,
    assignmentId: string,
  ): Promise<EventAssignmentResponseDto> {
    await this.findOwnProposal(actor, assignmentId);
    if (
      !(await this.repository.rejectIfProposed(assignmentId, actor.accountId))
    )
      throw new ConflictException(
        'This proposal was already decided or withdrawn',
      );

    await this.domainEvents.emit({
      log: {
        action: 'ASSIGNMENT_REJECTED',
        actorId: actor.accountId,
        subjectType: 'EventAssignment',
        subjectId: assignmentId,
        safeBefore: { status: 'PROPOSED' },
        safeAfter: { status: 'OWNER_REJECTED' },
      },
      notify: await this.rejected(assignmentId),
    });

    return this.view(assignmentId);
  }

  /**
   * The lead organization acts through its role holders (2026-11-25): @OrgRoles has checked the role,
   * so this only checks that the caller's organization is the one leading the event.
   */
  private async requireLead(actor: ActiveMembership, eventId: string) {
    const event = await this.repository.findEventLead(eventId);
    if (!event) throw new NotFoundException('Event not found');
    if (event.leadOrganizationId !== actor.organizationId)
      throw new ForbiddenException(
        "Only the event's lead organization can do this",
      );
    return event;
  }

  /** As requireLead, and the event must still be active: proposals change nothing once it is over. */
  private async requireActiveLead(
    actor: ActiveMembership,
    eventId: string,
  ): Promise<void> {
    const event = await this.requireLead(actor, eventId);
    if (event.status !== EventStatus.ACTIVE)
      throw new ConflictException('This event is not active');
  }

  // A proposal for another organization's stock is 404, so its existence isn't revealed.
  private async findOwnProposal(actor: ActiveMembership, assignmentId: string) {
    const assignment =
      await this.repository.findAssignmentForDecision(assignmentId);
    if (
      !assignment ||
      assignment.stockContribution.participation.organizationId !==
        actor.organizationId
    ) {
      throw new NotFoundException('Assignment not found');
    }
    if (assignment.status !== EventAssignmentStatus.PROPOSED)
      throw new ConflictException(
        'This proposal was already decided or withdrawn',
      );
    return assignment;
  }

  /**
   * One proposal for a live push, to the members of the two organizations that list it: the stock owner and the
   * event's lead. null for anyone else.
   */
  async getForViewer(
    auth: AuthenticatedSession,
    assignmentId: string,
  ): Promise<EventAssignmentResponseDto | null> {
    const membership = await this.membershipService.findActiveByAccountId(
      auth.accountId,
    );
    const assignment =
      membership && (await this.repository.findAssignment(assignmentId));
    if (!membership || !assignment) return null;
    const owner = assignment.stockContribution.participation.organization.id;
    const lead = (
      await this.repository.findEventLead(
        eventOf(assignment.item.request.eventId),
      )
    )?.leadOrganizationId;
    if (
      membership.organizationId !== owner &&
      membership.organizationId !== lead
    )
      return null;
    return toEventAssignmentResponse(assignment, this.storageService.media);
  }

  // ── Notices ──

  // A proposal, or its withdrawal, is the stock owner's to answer: its coordinators hear of it.
  private async toOwner(
    type: 'ASSIGNMENT_PROPOSED' | 'ASSIGNMENT_WITHDRAWN',
    assignmentId: string,
  ): Promise<NotifySpecInput> {
    const a = await this.notices.assignment(assignmentId);
    const portion = {
      itemDescription: a.itemDescription,
      requestTitle: a.requestTitle,
      quantity: a.quantity,
      unit: a.unit,
      stockName: a.stockName,
      ...(a.eventId ? { eventId: a.eventId } : {}),
    };
    return {
      type,
      to: [recipients.coordinators(a.ownerOrganizationId)],
      subjectType: 'EventAssignment',
      subjectId: assignmentId,
      params:
        type === 'ASSIGNMENT_PROPOSED'
          ? { ...portion, eventTitle: a.eventTitle }
          : portion,
    } as NotifySpecInput;
  }

  // The requester learns who will supply it; the lead learns its proposal was taken.
  private async accepted(
    assignmentId: string,
    missionId: string,
    { toLead }: { toLead: boolean },
  ): Promise<NotifySpecInput> {
    const a = await this.notices.assignment(assignmentId);
    return {
      type: 'ASSIGNMENT_ACCEPTED',
      to: [
        recipients.requester(a.requester),
        ...(toLead ? recipients.lead(a.leadOrganizationId) : []),
      ],
      subjectType: 'Mission',
      subjectId: missionId,
      params: {
        itemDescription: a.itemDescription,
        requestTitle: a.requestTitle,
        quantity: a.quantity,
        unit: a.unit,
        organizationName: a.ownerName,
      },
    };
  }

  // The item still needs someone's stock: the lead decides what to propose instead.
  private async rejected(assignmentId: string): Promise<NotifySpecInput[]> {
    const a = await this.notices.assignment(assignmentId);
    const lead = recipients.lead(a.leadOrganizationId);
    if (lead.length === 0) return [];
    return [
      {
        type: 'ASSIGNMENT_REJECTED',
        to: lead,
        subjectType: 'EventAssignment',
        subjectId: assignmentId,
        params: {
          itemDescription: a.itemDescription,
          requestTitle: a.requestTitle,
          quantity: a.quantity,
          unit: a.unit,
          organizationName: a.ownerName,
          ...(a.eventId ? { eventId: a.eventId } : {}),
        },
      },
    ];
  }

  private async view(
    assignmentId: string,
  ): Promise<EventAssignmentResponseDto> {
    const assignment = await this.repository.findAssignment(assignmentId);
    if (!assignment) throw new NotFoundException('Assignment not found');
    return toEventAssignmentResponse(assignment, this.storageService.media);
  }

  private page(
    items: EventAssignmentView[],
    total: number,
    query: ListEventAssignmentsQueryDto,
  ): ListEventAssignmentsResponseDto {
    return {
      items: items.map((v) =>
        toEventAssignmentResponse(v, this.storageService.media),
      ),
      total,
      limit: query.limit,
      offset: query.offset,
    };
  }
}
