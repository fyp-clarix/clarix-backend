import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Transactional } from '@nestjs-cls/transactional';
import { Prisma } from '../../generated/prisma/client.js';
import {
  EventStatus,
  MembershipRole,
  ParticipationRole,
  VerificationStatus,
} from '../../generated/prisma/enums.js';
import { DomainEventService } from '../domain-event/domain-event.service.js';
import { NoticeContext } from '../notification/notice-context.js';
import { recipients } from '../notification/recipients.js';
import type { AuthenticatedSession } from '../auth/session/session.types.js';
import { MembershipService } from '../organization/membership/membership.service.js';
import type { CreateEventDto } from './dto/create-event/create-event.dto.js';
import type { EventDetailResponseDto } from './dto/event-detail-response.dto.js';
import type { EventResponseDto } from './dto/event-response.dto.js';
import type { ListEventsQueryDto } from './dto/list-events/list-events.dto.js';
import type { ListEventsResponseDto } from './dto/list-events/list-events-response.dto.js';
import type { ParticipationResponseDto } from './dto/participation-response.dto.js';
import { toEventDetailResponse, toEventResponse, toParticipationResponse } from './event.mappers.js';
import { EventRepository, type ParticipationView } from './event.repository.js';
import { MediaService } from '../storage/media/media.service.js';
import { StorageService } from '../storage/storage.service.js';
import { roleAllows } from '../organization/membership/membership.roles.js';

/** The most events the home page hero shows. */
export const MAX_FEATURED = 5;

// Event creation and both kinds of invitation. Accepting and declining are in EventParticipationService.
@Injectable()
export class EventService {
  constructor(
    private readonly repository: EventRepository,
    private readonly membershipService: MembershipService,
    private readonly domainEvents: DomainEventService,
    private readonly mediaService: MediaService,
    private readonly storageService: StorageService,
    private readonly notices: NoticeContext,
  ) {}

  // SYSTEM_ADMIN. A new event waits for its lead organization.
  @Transactional()
  async createEvent(actorId: string, { title, description }: CreateEventDto): Promise<EventResponseDto> {
    const event = await this.repository.createEvent({ createdById: actorId, title, description: description || null });

    await this.domainEvents.emit({
      log: {
        action: 'EVENT_CREATED',
        actorId,
        subjectType: 'Event',
        subjectId: event.id,
        safeAfter: { status: 'AWAITING_LEAD' },
      },
    });

    return toEventResponse(event, this.storageService.media);
  }

  // SYSTEM_ADMIN: every event, newest first, with any lead invitation still waiting.
  async listEvents(query: ListEventsQueryDto): Promise<ListEventsResponseDto> {
    const { items, total } = await this.repository.findManyEvents({ status: query.status }, query);
    return {
      items: items.map((row) => this.toAdminRow(row)),
      total,
      limit: query.limit,
      offset: query.offset,
    };
  }

  /** One row of the admin event list, for a live push. */
  async getAdminRow(eventId: string): Promise<ListEventsResponseDto['items'][number] | null> {
    const { items } = await this.repository.findManyEvents({ id: eventId }, { limit: 1, offset: 0 });
    return items[0] ? this.toAdminRow(items[0]) : null;
  }

  private toAdminRow({ participations, ...event }: Awaited<ReturnType<EventRepository['findManyEvents']>>['items'][number]) {
    const lead = participations[0]?.organization;
    return { ...toEventResponse(event, this.storageService.media), pendingLead: lead ? { organizationId: lead.id, organizationName: lead.name } : null };
  }

  // The system admin, and active members of an organization invited to or taking part in the event.
  // Anyone else gets 404, so the response doesn't reveal that the event exists.
  async getEventDetail(auth: AuthenticatedSession, eventId: string): Promise<EventDetailResponseDto> {
    if (auth.platformRole !== 'SYSTEM_ADMIN') {
      const membership = await this.membershipService.findActiveByAccountId(auth.accountId);
      if (!membership || !(await this.repository.hasOpenParticipation(eventId, membership.organizationId))) {
        throw new NotFoundException('Event not found');
      }
    }

    const event = await this.repository.findEventDetail(eventId);
    if (!event) throw new NotFoundException('Event not found');
    return toEventDetailResponse(event, this.storageService.media);
  }

  // SYSTEM_ADMIN, while the event waits for its lead. One pending lead invitation at a time
  // (2026-11-22 decision): if it is declined, invite another organization.
  @Transactional()
  async inviteLead(actorId: string, eventId: string, organizationId: string): Promise<ParticipationResponseDto> {
    const event = await this.repository.findEventById(eventId);
    if (!event) throw new NotFoundException('Event not found');
    if (event.status !== EventStatus.AWAITING_LEAD) {
      throw new ConflictException('Only an event awaiting its lead can get a lead invitation');
    }
    if (await this.repository.hasPendingLeadInvitation(eventId)) {
      throw new ConflictException('This event already has a pending lead invitation');
    }
    await this.requireVerified(organizationId);

    const participation = await this.invite(
      { eventId, organizationId, invitedById: actorId, role: ParticipationRole.LEAD },
      'This event already has a pending lead invitation',
    );
    return toParticipationResponse(participation, this.storageService.media);
  }

  // The lead organization acts through its role holders (2026-11-25 decision): any active
  // LEAD_COORDINATOR of it may invite, not only the account that accepted leadership.
  @Transactional()
  // Checked before the event itself, so a non-lead gets 403 whether or not the event exists.
  async inviteParticipant(actorId: string, eventId: string, organizationId: string): Promise<ParticipationResponseDto> {
    const lead = await this.repository.findActiveLead(eventId);
    const membership = await this.membershipService.findActiveByAccountId(actorId);
    const leadsEvent = lead !== null && membership?.organizationId === lead.organizationId && roleAllows(membership.role, [MembershipRole.LEAD_COORDINATOR]);
    if (!leadsEvent) throw new ForbiddenException("Only the event's lead can invite organizations");

    // An active lead implies the event exists; it must still be ACTIVE (not paused or closed).
    const event = await this.repository.findEventById(eventId);
    if (!event) throw new NotFoundException('Event not found');
    if (event.status !== EventStatus.ACTIVE) throw new ConflictException('Only an active event can invite organizations');
    await this.requireVerified(organizationId);

    const participation = await this.invite(
      { eventId, organizationId, invitedById: actorId, role: ParticipationRole.PARTICIPANT },
      'This organization is already invited to or taking part in the event',
    );
    return toParticipationResponse(participation, this.storageService.media);
  }

  // SYSTEM_ADMIN. Features or unfeatures the event on the home page hero. Only a public event that is not
  // closed can be featured, and at most MAX_FEATURED at once. Repeating the current state changes nothing.
  @Transactional()
  async setFeatured(actorId: string, eventId: string, featured: boolean): Promise<EventResponseDto> {
    await this.repository.lockFeatured();
    const event = await this.repository.findEventById(eventId);
    if (!event) throw new NotFoundException('Event not found');
    if ((event.featuredAt !== null) === featured) return toEventResponse(event, this.storageService.media);

    if (featured) {
      if (event.status === EventStatus.AWAITING_LEAD || event.status === EventStatus.CLOSED) {
        throw new ConflictException('Only an event that has its lead and is not closed can be featured');
      }
      if ((await this.repository.countFeatured()) >= MAX_FEATURED) {
        throw new ConflictException(`${MAX_FEATURED} events are already featured; unfeature one first`);
      }
    }

    const updated = await this.repository.setFeaturedAt(eventId, featured ? new Date() : null);
    await this.domainEvents.emit({ log: { action: 'EVENT_FEATURE_CHANGED', actorId, subjectType: 'Event', subjectId: eventId, safeAfter: { featured } } });
    return toEventResponse(updated, this.storageService.media);
  }

  // SYSTEM_ADMIN. The event's cover picture; the change and its log row commit together.
  setCover(actorId: string, eventId: string, upload: Buffer): Promise<{ url: string }> {
    return this.mediaService.replace('cover', eventId, upload, 'Event not found', (sha256) => this.logCover(actorId, eventId, sha256));
  }

  removeCover(actorId: string, eventId: string): Promise<void> {
    return this.mediaService.remove('cover', eventId, 'Event not found', (sha256) => this.logCover(actorId, eventId, sha256));
  }

  private async logCover(actorId: string, eventId: string, sha256: string | null): Promise<void> {
    await this.domainEvents.emit({ log: { action: 'EVENT_COVER_CHANGED', actorId, subjectType: 'Event', subjectId: eventId, safeAfter: { sha256 } } });
  }

  // A body reference, so an unknown or unverified organization is a 400 rather than a 404.
  private async requireVerified(organizationId: string): Promise<void> {
    const organization = await this.repository.findOrganizationStatus(organizationId);
    if (!organization) throw new BadRequestException('Unknown organization');
    if (organization.verificationStatus !== VerificationStatus.VERIFIED) {
      throw new BadRequestException('Only a verified organization can be invited');
    }
  }

  // Creates the invitation and its log row. The partial unique indexes turn a duplicate into P2002.
  private async invite(
    data: { eventId: string; organizationId: string; invitedById: string; role: ParticipationRole },
    conflictMessage: string,
  ): Promise<ParticipationView> {
    let participation: ParticipationView;
    try {
      participation = await this.repository.createInvitation(data);
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw new ConflictException(conflictMessage);
      throw e;
    }

    await this.domainEvents.emit({
      log: {
        action: 'EVENT_INVITATION_SENT',
        actorId: data.invitedById,
        subjectType: 'EventParticipation',
        subjectId: participation.id,
        safeAfter: { eventId: data.eventId, organizationId: data.organizationId, role: data.role, status: 'PENDING' },
      },
      // The invited organization's ORG_ADMINs and LEAD_COORDINATORs answer it (only a LEAD_COORDINATOR for the lead).
      notify: [
        {
          type: 'EVENT_INVITATION_SENT',
          to: [recipients.roles(data.organizationId, 'ORG_ADMIN', 'LEAD_COORDINATOR')],
          subjectType: 'EventParticipation',
          subjectId: participation.id,
          params: { eventTitle: (await this.notices.participation(participation.id)).eventTitle, role: data.role },
        },
      ],
    });

    return participation;
  }
}
