import { ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Transactional } from '@nestjs-cls/transactional';
import { randomUUID } from 'node:crypto';
import { Prisma } from '../../generated/prisma/client.js';
import { EventStatus, MembershipRole, ParticipationRole, ParticipationStatus } from '../../generated/prisma/enums.js';
import { DomainEventService } from '../domain-event/domain-event.service.js';
import { InventoryService } from '../organization/inventory/inventory.service.js';
import { StorageService } from '../storage/storage.service.js';
import type { ActiveMembership } from '../organization/membership/membership.types.js';
import type { AcceptInvitationDto } from './dto/accept-invitation/accept-invitation.dto.js';
import type { ListParticipationsQueryDto } from './dto/list-participations/list-participations.dto.js';
import type { ListParticipationsResponseDto } from './dto/list-participations/list-participations-response.dto.js';
import type { ParticipationResponseDto } from './dto/participation-response.dto.js';
import { toParticipationResponse } from './event.mappers.js';
import { EventRepository, type InvitationView } from './event.repository.js';

// An organization's side of events: its invitations, and accepting or declining them.
// Every method runs behind @OrgRoles, so the actor is an active member of a verified organization.
@Injectable()
export class EventParticipationService {
  constructor(
    private readonly repository: EventRepository,
    private readonly inventoryService: InventoryService,
    private readonly domainEvents: DomainEventService,
    private readonly storage: StorageService,
  ) {}

  // Any member. Without a status, the open ones: PENDING invitations and ACTIVE participations.
  async listForOrganization(organizationId: string, query: ListParticipationsQueryDto): Promise<ListParticipationsResponseDto> {
    const statuses = query.status ? [query.status] : [ParticipationStatus.PENDING, ParticipationStatus.ACTIVE];
    const { items, total } = await this.repository.findManyForOrganization(organizationId, statuses, query);

    return {
      items: items.map(({ event: { coverKey, ...event }, ...participation }) => ({
        ...toParticipationResponse(participation, this.storage.media),
        event: { ...event, coverUrl: this.storage.mediaUrl(coverKey) },
      })),
      total,
      limit: query.limit,
      offset: query.offset,
    };
  }

  // PENDING → ACTIVE, with the declared stock moved out of the organization's inventory, in one
  // transaction: a refused contribution rolls back the acceptance too. Accepting the lead invitation
  // needs a LEAD_COORDINATOR, records them as the named lead and activates the event.
  @Transactional()
  async accept(actor: ActiveMembership, participationId: string, { contributions }: AcceptInvitationDto): Promise<ParticipationResponseDto> {
    const invitation = await this.findPendingInvitation(actor, participationId);
    const isLead = invitation.role === ParticipationRole.LEAD;

    if (isLead) {
      if (actor.role !== MembershipRole.LEAD_COORDINATOR) {
        throw new ForbiddenException('Only a LEAD_COORDINATOR can accept leadership of an event');
      }
      if (invitation.event.status !== EventStatus.AWAITING_LEAD) throw new ConflictException('This event already has a lead');
    } else if (invitation.event.status !== EventStatus.ACTIVE) {
      throw new ConflictException('This event is not active');
    }

    // Ties the acceptance, the activation, each contribution and each inventory change together.
    const correlationId = randomUUID();

    let accepted: boolean;
    try {
      accepted = await this.repository.acceptIfPending(invitation.id, {
        acceptedById: actor.accountId,
        acceptedLeadId: isLead ? actor.accountId : null,
      });
    } catch (e) {
      // EventParticipation_one_active_lead: another lead acceptance won the race.
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw new ConflictException('This event already has a lead');
      throw e;
    }
    if (!accepted) throw new ConflictException('This invitation was already answered');

    if (isLead && !(await this.repository.activateIfAwaitingLead(invitation.eventId))) {
      throw new ConflictException('This event already has a lead');
    }

    await this.domainEvents.emit({
      log: {
        action: 'EVENT_INVITATION_ACCEPTED',
        actorId: actor.accountId,
        subjectType: 'EventParticipation',
        subjectId: invitation.id,
        correlationId,
        safeBefore: { status: 'PENDING' },
        safeAfter: { status: 'ACTIVE', role: invitation.role },
      },
    });

    if (isLead) {
      await this.domainEvents.emit({
        log: {
          action: 'EVENT_ACTIVATED',
          actorId: actor.accountId,
          subjectType: 'Event',
          subjectId: invitation.eventId,
          correlationId,
          safeBefore: { status: 'AWAITING_LEAD' },
          safeAfter: { status: 'ACTIVE', leadOrganizationId: actor.organizationId, leadAccountId: actor.accountId },
        },
      });
    }

    for (const { inventoryId, quantity } of contributions) {
      await this.inventoryService.takeForContribution(actor, inventoryId, quantity, correlationId);
      const contributedQuantity = new Prisma.Decimal(quantity).toString();
      const contribution = await this.repository.createContribution({ participationId: invitation.id, inventoryId, quantity: contributedQuantity });

      await this.domainEvents.emit({
        log: {
          action: 'EVENT_STOCK_CONTRIBUTED',
          actorId: actor.accountId,
          subjectType: 'EventStockContribution',
          subjectId: contribution.id,
          correlationId,
          safeAfter: { participationId: invitation.id, inventoryId, contributedQuantity },
        },
      });
    }

    return toParticipationResponse(await this.repository.findParticipation(invitation.id), this.storage.media);
  }

  // PENDING → DECLINED. Declining the lead invitation leaves the event waiting; the system admin
  // may then invite another organization.
  @Transactional()
  async decline(actor: ActiveMembership, participationId: string): Promise<ParticipationResponseDto> {
    const invitation = await this.findPendingInvitation(actor, participationId);
    if (!(await this.repository.declineIfPending(invitation.id))) throw new ConflictException('This invitation was already answered');

    await this.domainEvents.emit({
      log: {
        action: 'EVENT_INVITATION_DECLINED',
        actorId: actor.accountId,
        subjectType: 'EventParticipation',
        subjectId: invitation.id,
        safeBefore: { status: 'PENDING' },
        safeAfter: { status: 'DECLINED', role: invitation.role },
      },
    });

    return toParticipationResponse(await this.repository.findParticipation(invitation.id), this.storage.media);
  }

  // Scoped to the actor's organization: another organization's invitation is a 404.
  private async findPendingInvitation(actor: ActiveMembership, participationId: string): Promise<InvitationView> {
    const invitation = await this.repository.findInvitation(participationId, actor.organizationId);
    if (!invitation) throw new NotFoundException('Invitation not found');
    if (invitation.status !== ParticipationStatus.PENDING) throw new ConflictException('This invitation was already answered');
    return invitation;
  }
}
