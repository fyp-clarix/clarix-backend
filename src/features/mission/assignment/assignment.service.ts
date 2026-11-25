import { randomUUID } from 'node:crypto';
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Transactional } from '@nestjs-cls/transactional';
import { Prisma } from '../../../generated/prisma/client.js';
import {
  EventAssignmentStatus,
  EventStatus,
  ItemType,
  MembershipRole,
  ParticipationStatus,
  RequestItemStatus,
  StockContributionStatus,
} from '../../../generated/prisma/enums.js';
import { ActivityLogService } from '../../activity-log/activity-log.service.js';
import type { AuthenticatedSession } from '../../auth/session/session.types.js';
import { MembershipService } from '../../organization/membership/membership.service.js';
import type { ActiveMembership } from '../../organization/membership/membership.types.js';
import { StorageService } from '../../storage/storage.service.js';
import type { AssignmentResponseDto, ListAssignmentsQueryDto, ListAssignmentsResponseDto } from '../dto/assignment-response.dto.js';
import type { ProposeAssignmentDto } from '../dto/propose-assignment.dto.js';
import { toAssignmentResponse } from './assignment.mappers.js';
import { AssignmentRepository, type AssignmentView } from './assignment.repository.js';

@Injectable()
export class AssignmentService {
  constructor(
    private readonly repository: AssignmentRepository,
    private readonly membershipService: MembershipService,
    private readonly activityLogService: ActivityLogService,
    private readonly storageService: StorageService,
  ) {}

  /**
   * The lead organization, through any of its LEAD_COORDINATORs, proposes part of one organization's
   * declared stock for one request item. Nothing is reserved yet: accept re-checks the quantities.
   */
  @Transactional()
  async propose(auth: AuthenticatedSession, eventId: string, dto: ProposeAssignmentDto): Promise<AssignmentResponseDto> {
    await this.requireLeadCoordinator(auth, eventId);

    const contribution = await this.repository.findContribution(dto.stockContributionId);
    if (!contribution || contribution.eventId !== eventId) throw new BadRequestException('Stock not found in this event');
    if (contribution.status !== StockContributionStatus.ACTIVE || contribution.participationStatus !== ParticipationStatus.ACTIVE) {
      throw new BadRequestException('This stock is no longer available to the event');
    }

    const item = await this.repository.findItem(dto.itemId);
    if (!item || item.eventId !== eventId) throw new BadRequestException('Request item not found in this event');
    if (item.type === ItemType.FUNDS) throw new BadRequestException('Funds items are donated, not allocated stock');
    if (item.status !== RequestItemStatus.OPEN) throw new BadRequestException('This request item is no longer open');
    if (item.categoryId !== contribution.categoryId) throw new BadRequestException("The stock's category does not match the item");
    if (item.unit !== contribution.unit) throw new BadRequestException("The stock's unit does not match the item");

    // Exact decimals: floating point would wrongly refuse a proposal that fills the need exactly.
    await this.repository.lockItem(item.id);
    const quantity = new Prisma.Decimal(dto.quantity);
    const unreserved = item.targetQuantity.minus(await this.repository.reservedForItem(item.id));
    if (quantity.gt(unreserved)) throw new ConflictException('More than the item still needs');
    if (quantity.gt(contribution.remainingQuantity)) throw new ConflictException('More than the stock has left');

    const assignment = await this.repository.createAssignment({
      stockContributionId: contribution.id,
      itemId: item.id,
      proposedById: auth.accountId,
      quantity: dto.quantity,
    });

    await this.activityLogService.record({
      action: 'ASSIGNMENT_PROPOSED',
      actorId: auth.accountId,
      subjectType: 'EventAssignment',
      subjectId: assignment.id,
      safeAfter: { stockContributionId: contribution.id, itemId: item.id, quantity: dto.quantity, status: 'PROPOSED' },
    });

    return toAssignmentResponse(assignment, this.storageService.media);
  }

  /** The lead takes back a proposal the owner hasn't decided yet. */
  @Transactional()
  async withdraw(auth: AuthenticatedSession, eventId: string, assignmentId: string): Promise<AssignmentResponseDto> {
    await this.requireLeadCoordinator(auth, eventId);
    const assignment = await this.repository.findAssignment(assignmentId);
    if (!assignment || assignment.item.request.eventId !== eventId) throw new NotFoundException('Assignment not found');
    if (!(await this.repository.withdrawIfProposed(assignmentId))) throw new ConflictException('This proposal was already decided or withdrawn');

    await this.activityLogService.record({
      action: 'ASSIGNMENT_WITHDRAWN',
      actorId: auth.accountId,
      subjectType: 'EventAssignment',
      subjectId: assignmentId,
      safeBefore: { status: 'PROPOSED' },
      safeAfter: { status: 'CANCELLED' },
    });

    return this.view(assignmentId);
  }

  // The system admin and active members of the event's lead organization. Anyone else gets 404,
  // as with the event detail, so the response doesn't reveal that the event exists.
  async listForEvent(auth: AuthenticatedSession, eventId: string, query: ListAssignmentsQueryDto): Promise<ListAssignmentsResponseDto> {
    const event = await this.repository.findEventLead(eventId);
    if (!event) throw new NotFoundException('Event not found');
    if (auth.platformRole !== 'SYSTEM_ADMIN') {
      const membership = await this.membershipService.findActiveByAccountId(auth.accountId);
      if (!event.leadOrganizationId || membership?.organizationId !== event.leadOrganizationId) throw new NotFoundException('Event not found');
    }

    const { items, total } = await this.repository.findManyForEvent(eventId, [query.status ?? EventAssignmentStatus.PROPOSED], query);
    return this.page(items, total, query);
  }

  /** Proposals for the organization's own stock; @OrgRoles has already checked the caller belongs to it. */
  async listForOwner(organizationId: string, query: ListAssignmentsQueryDto): Promise<ListAssignmentsResponseDto> {
    const { items, total } = await this.repository.findManyForOwner(organizationId, [query.status ?? EventAssignmentStatus.PROPOSED], query);
    return this.page(items, total, query);
  }

  /**
   * The stock owner (any LEAD_COORDINATOR or COORDINATOR, checked by @OrgRoles) accepts: one commitment
   * and its mission are created and the stock leaves the contribution. Locks the item, then the stock, and
   * re-checks both, so two acceptances can never take more than the item needs or the stock has.
   */
  @Transactional()
  async accept(actor: ActiveMembership, assignmentId: string): Promise<AssignmentResponseDto> {
    const assignment = await this.findOwnProposal(actor, assignmentId);

    const event = await this.repository.findEventLead(assignment.stockContribution.participation.eventId);
    if (event?.status !== EventStatus.ACTIVE) throw new ConflictException('This event is not active');

    await this.repository.lockItem(assignment.itemId);
    await this.repository.lockContribution(assignment.stockContributionId);

    const item = await this.repository.findItem(assignment.itemId);
    if (item?.status !== RequestItemStatus.OPEN) throw new ConflictException('This request item is no longer open');
    const contribution = await this.repository.findContribution(assignment.stockContributionId);
    if (contribution?.status !== StockContributionStatus.ACTIVE || contribution.participationStatus !== ParticipationStatus.ACTIVE) {
      throw new ConflictException('This stock is no longer available to the event');
    }
    const unreserved = item.targetQuantity.minus(await this.repository.reservedForItem(item.id));
    if (assignment.quantity.gt(unreserved)) throw new ConflictException('The item no longer needs this much');
    if (assignment.quantity.gt(contribution.remainingQuantity)) throw new ConflictException('Not enough of this stock is left');

    const created = await this.repository.accept({
      assignmentId,
      deciderId: actor.accountId,
      itemId: item.id,
      stockContributionId: contribution.id,
      contributorOrganizationId: actor.organizationId,
      quantity: assignment.quantity,
    });
    // Throwing rolls back whatever accept already wrote.
    if (!created) throw new ConflictException('This proposal was already decided, or not enough stock is left');

    await this.activityLogService.record({
      action: 'ASSIGNMENT_ACCEPTED',
      actorId: actor.accountId,
      subjectType: 'EventAssignment',
      subjectId: assignmentId,
      correlationId: randomUUID(),
      safeBefore: { status: 'PROPOSED' },
      safeAfter: { status: 'OWNER_ACCEPTED', commitmentId: created.commitmentId, missionId: created.missionId, quantity: assignment.quantity.toString() },
    });

    return this.view(assignmentId);
  }

  /** The stock owner declines; the stock stays declared to the event. */
  @Transactional()
  async reject(actor: ActiveMembership, assignmentId: string): Promise<AssignmentResponseDto> {
    await this.findOwnProposal(actor, assignmentId);
    if (!(await this.repository.rejectIfProposed(assignmentId, actor.accountId))) throw new ConflictException('This proposal was already decided or withdrawn');

    await this.activityLogService.record({
      action: 'ASSIGNMENT_REJECTED',
      actorId: actor.accountId,
      subjectType: 'EventAssignment',
      subjectId: assignmentId,
      safeBefore: { status: 'PROPOSED' },
      safeAfter: { status: 'OWNER_REJECTED' },
    });

    return this.view(assignmentId);
  }

  /**
   * The lead organization acts through its role holders (2026-11-25): any active LEAD_COORDINATOR of it
   * may propose or withdraw, while the event is active.
   */
  private async requireLeadCoordinator(auth: AuthenticatedSession, eventId: string): Promise<void> {
    const event = await this.repository.findEventLead(eventId);
    if (!event) throw new NotFoundException('Event not found');
    if (event.status !== EventStatus.ACTIVE) throw new ConflictException('This event is not active');
    if (!event.leadOrganizationId) throw new ConflictException('This event has no lead organization yet');

    const membership = await this.membershipService.findActiveByAccountId(auth.accountId);
    if (membership?.organizationId !== event.leadOrganizationId || membership.role !== MembershipRole.LEAD_COORDINATOR) {
      throw new ForbiddenException("Only a lead coordinator of the event's lead organization can do this");
    }
  }

  // A proposal for another organization's stock is 404, so its existence isn't revealed.
  private async findOwnProposal(actor: ActiveMembership, assignmentId: string) {
    const assignment = await this.repository.findAssignmentForDecision(assignmentId);
    if (!assignment || assignment.stockContribution.participation.organizationId !== actor.organizationId) {
      throw new NotFoundException('Assignment not found');
    }
    if (assignment.status !== EventAssignmentStatus.PROPOSED) throw new ConflictException('This proposal was already decided or withdrawn');
    return assignment;
  }

  private async view(assignmentId: string): Promise<AssignmentResponseDto> {
    const assignment = await this.repository.findAssignment(assignmentId);
    if (!assignment) throw new NotFoundException('Assignment not found');
    return toAssignmentResponse(assignment, this.storageService.media);
  }

  private page(items: AssignmentView[], total: number, query: ListAssignmentsQueryDto): ListAssignmentsResponseDto {
    return { items: items.map((v) => toAssignmentResponse(v, this.storageService.media)), total, limit: query.limit, offset: query.offset };
  }
}
