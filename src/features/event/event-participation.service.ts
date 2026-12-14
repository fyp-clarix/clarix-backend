import { ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Transactional } from '@nestjs-cls/transactional';
import { randomUUID } from 'node:crypto';
import { Prisma } from '../../generated/prisma/client.js';
import { EventStatus, MembershipRole, ParticipationRole, ParticipationStatus } from '../../generated/prisma/enums.js';
import { DomainEventService } from '../domain-event/domain-event.service.js';
import { NoticeContext } from '../notification/notice-context.js';
import { MembershipService } from '../organization/membership/membership.service.js';
import type { AuthenticatedSession } from '../auth/session/session.types.js';
import type { NotifySpecInput } from '../notification/notification.service.js';
import { recipients } from '../notification/recipients.js';
import { InventoryService } from '../organization/inventory/inventory.service.js';
import { StorageService } from '../storage/storage.service.js';
import type { ActiveMembership } from '../organization/membership/membership.types.js';
import type { AcceptInvitationDto } from './dto/accept-invitation/accept-invitation.dto.js';
import type { ListParticipationsQueryDto } from './dto/list-participations/list-participations.dto.js';
import type { ListParticipationsResponseDto } from './dto/list-participations/list-participations-response.dto.js';
import type { ParticipationResponseDto } from './dto/participation-response.dto.js';
import { toParticipationResponse } from './event.mappers.js';
import { EventRepository, type InvitationView } from './event.repository.js';
import { roleAllows } from '../organization/membership/membership.roles.js';

// An organization's side of events: its invitations, and accepting or declining them.
// Every method runs behind @OrgRoles, so the actor is an active member of a verified organization.
@Injectable()
export class EventParticipationService {
  constructor(
    private readonly repository: EventRepository,
    private readonly inventoryService: InventoryService,
    private readonly domainEvents: DomainEventService,
    private readonly storage: StorageService,
    private readonly notices: NoticeContext,
    private readonly membershipService: MembershipService,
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
      if (!roleAllows(actor.role, [MembershipRole.LEAD_COORDINATOR])) {
        throw new ForbiddenException('Only an ORG_ADMIN or LEAD_COORDINATOR can accept leadership of an event');
      }
      if (invitation.event.status !== EventStatus.AWAITING_LEAD) throw new ConflictException('This event already has a lead');
    } else if (invitation.event.status !== EventStatus.ACTIVE) {
      throw new ConflictException('This event is not active');
    }

    // Ties the acceptance, the activation, each contribution and each inventory change together.
    const correlationId = randomUUID();
    const context = await this.notices.participation(invitation.id);
    const names = { eventTitle: context.eventTitle, organizationName: context.organizationName };
    const event = { subjectType: 'Event', subjectId: invitation.eventId } as const;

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
      // The lead hears who joined; a lead's own acceptance is announced as the activation below.
      notify: isLead ? [] : this.toLead(context.leadOrganizationId, { type: 'EVENT_PARTICIPANT_JOINED', ...event, params: names }),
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
        notify: [{ type: 'EVENT_ACTIVATED', to: [recipients.systemAdmins], ...event, params: names }],
      });
    }

    await this.declareStock(actor, invitation.id, event, isLead ? actor.organizationId : context.leadOrganizationId, names, contributions, correlationId);

    return toParticipationResponse(await this.repository.findParticipation(invitation.id), this.storage.media);
  }

  /**
   * More stock declared for an event the organization already takes part in (2026-12-14 decision): the same rows as
   * on accepting, taken from its inventory, while the event is active. Each declaration is a new contribution row.
   */
  @Transactional()
  async contribute(actor: ActiveMembership, participationId: string, { contributions }: AcceptInvitationDto): Promise<ParticipationResponseDto> {
    const participation = await this.repository.findInvitation(participationId, actor.organizationId);
    if (!participation) throw new NotFoundException('Participation not found');
    if (participation.status !== ParticipationStatus.ACTIVE) throw new ConflictException('Your organization is not taking part in this event');
    if (participation.event.status !== EventStatus.ACTIVE) throw new ConflictException('This event is not active');

    const correlationId = randomUUID();
    const context = await this.notices.participation(participation.id);
    const names = { eventTitle: context.eventTitle, organizationName: context.organizationName };
    const event = { subjectType: 'Event', subjectId: participation.eventId } as const;
    await this.declareStock(actor, participation.id, event, context.leadOrganizationId, names, contributions, correlationId);

    return toParticipationResponse(await this.repository.findParticipation(participation.id), this.storage.media);
  }

  // Moves each declared amount out of the organization's inventory into a new event contribution, logged and
  // announced to the lead. A refused row (not enough stock, another organization's row) rolls the whole call back.
  private async declareStock(
    actor: ActiveMembership,
    participationId: string,
    event: { subjectType: 'Event'; subjectId: string },
    leadOrganizationId: string | null,
    names: { eventTitle: string; organizationName: string },
    contributions: AcceptInvitationDto['contributions'],
    correlationId: string,
  ): Promise<void> {
    for (const { inventoryId, quantity } of contributions) {
      const stock = await this.inventoryService.takeForContribution(actor, inventoryId, quantity, correlationId);
      const contributedQuantity = new Prisma.Decimal(quantity).toString();
      const contribution = await this.repository.createContribution({ participationId, inventoryId, quantity: contributedQuantity });

      await this.domainEvents.emit({
        log: {
          action: 'EVENT_STOCK_CONTRIBUTED',
          actorId: actor.accountId,
          subjectType: 'EventStockContribution',
          subjectId: contribution.id,
          correlationId,
          safeAfter: { participationId, inventoryId, contributedQuantity },
        },
        notify: this.toLead(leadOrganizationId, {
          type: 'EVENT_STOCK_CONTRIBUTED',
          ...event,
          params: { ...names, stockName: stock.name, quantity: contributedQuantity, unit: stock.unit },
        }),
      });
    }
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
      notify: await this.declinedNotices(invitation),
    });

    return toParticipationResponse(await this.repository.findParticipation(invitation.id), this.storage.media);
  }

  /** One of the viewer's organization's invitations or participations, for a live push; null for any other. */
  async getForViewer(auth: AuthenticatedSession, participationId: string): Promise<ParticipationResponseDto | null> {
    const membership = await this.membershipService.findActiveByAccountId(auth.accountId);
    if (!membership) return null;
    const participation = await this.repository.findParticipation(participationId).catch(() => null);
    if (participation?.organization.id !== membership.organizationId) return null;
    return toParticipationResponse(participation, this.storage.media);
  }

  // ── Notices ──

  // A declined lead invitation leaves the event waiting: the system admin invites another organization.
  private async declinedNotices(invitation: InvitationView): Promise<NotifySpecInput[]> {
    const context = await this.notices.participation(invitation.id);
    const notice = { subjectType: 'Event', subjectId: invitation.eventId, params: { eventTitle: context.eventTitle, organizationName: context.organizationName } } as const;
    if (invitation.role === ParticipationRole.LEAD) return [{ type: 'LEAD_INVITATION_DECLINED', to: [recipients.systemAdmins], ...notice }];
    return this.toLead(context.leadOrganizationId, { type: 'EVENT_PARTICIPANT_DECLINED', ...notice });
  }

  private toLead(leadOrganizationId: string | null, notice: Omit<NotifySpecInput, 'to'>): NotifySpecInput[] {
    const lead = recipients.lead(leadOrganizationId);
    return lead.length > 0 ? [{ ...notice, to: lead } as NotifySpecInput] : [];
  }

  // Scoped to the actor's organization: another organization's invitation is a 404.
  private async findPendingInvitation(actor: ActiveMembership, participationId: string): Promise<InvitationView> {
    const invitation = await this.repository.findInvitation(participationId, actor.organizationId);
    if (!invitation) throw new NotFoundException('Invitation not found');
    if (invitation.status !== ParticipationStatus.PENDING) throw new ConflictException('This invitation was already answered');
    return invitation;
  }
}
