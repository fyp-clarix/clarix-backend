import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Transactional } from '@nestjs-cls/transactional';
import { Prisma } from '../../../generated/prisma/client.js';
import {
  MembershipStatus,
  MissionStatus,
  VolunteerAssignmentStatus,
} from '../../../generated/prisma/enums.js';
import { DomainEventService } from '../../domain-event/domain-event.service.js';
import { NoticeContext } from '../../notification/notice-context.js';
import type { NotifySpecInput } from '../../notification/notification.service.js';
import { recipients } from '../../notification/recipients.js';
import type { AuthenticatedSession } from '../../auth/session/session.types.js';
import type { ActiveMembership } from '../../organization/membership/membership.types.js';
import type { MissionResponseDto } from '../dto/mission-response.dto.js';
import { MissionRepository } from '../mission.repository.js';
import { MissionService } from '../mission.service.js';
import type {
  ListMyVolunteerAssignmentsQueryDto,
  ListMyVolunteerAssignmentsResponseDto,
  MyVolunteerAssignmentDto,
} from './dto/my-volunteer-assignments.dto.js';
import type { OfferVolunteerDto } from './dto/offer-volunteer.dto.js';
import { toMyVolunteerAssignment } from './volunteer-assignment.mappers.js';

const OPEN_MISSION: MissionStatus[] = [
  MissionStatus.CREATED,
  MissionStatus.IN_PROGRESS,
];
const OPEN_OFFER: VolunteerAssignmentStatus[] = [
  VolunteerAssignmentStatus.OFFERED,
  VolunteerAssignmentStatus.ACCEPTED,
];
const FULL = 'This mission already has all the volunteers it needs';

@Injectable()
export class VolunteerAssignmentService {
  constructor(
    private readonly repository: MissionRepository,
    private readonly missionService: MissionService,
    private readonly domainEvents: DomainEventService,
    private readonly notices: NoticeContext,
  ) {}

  /**
   * The contributing organization (a LEAD_COORDINATOR or COORDINATOR, checked by @OrgRoles) offers its
   * open mission to one of its own active, volunteer-enabled members. No volunteer licence is recorded (2026-11-25).
   */
  @Transactional()
  async offer(
    actor: ActiveMembership,
    missionId: string,
    dto: OfferVolunteerDto,
  ): Promise<MissionResponseDto> {
    const mission = await this.repository.findMission(missionId);
    if (
      !mission ||
      mission.commitment.contributorOrganization.id !== actor.organizationId
    )
      throw new NotFoundException('Mission not found');
    if (!OPEN_MISSION.includes(mission.status))
      throw new ConflictException(
        'Only an open mission can be offered to volunteers',
      );

    const candidate = await this.repository.findVolunteerCandidate(
      dto.membershipId,
      actor.organizationId,
    );
    if (!candidate)
      throw new BadRequestException(
        'Not an active volunteer of your organization',
      );
    if (await this.repository.hasOpenOffer(missionId, dto.membershipId))
      throw new ConflictException(
        'This member was already offered the mission',
      );
    const capacity = await this.repository.findVolunteerCapacity(missionId);
    if (capacity?.cap != null && capacity.accepted >= capacity.cap)
      throw new ConflictException(FULL);

    let offer: { id: string };
    try {
      offer = await this.repository.createOffer(missionId, dto.membershipId);
    } catch (e) {
      // Two offers to the same member at once: the partial unique index lets only one through.
      if (
        e instanceof Prisma.PrismaClientKnownRequestError &&
        e.code === 'P2002'
      ) {
        throw new ConflictException(
          'This member was already offered the mission',
        );
      }
      throw e;
    }

    await this.domainEvents.emit({
      log: {
        action: 'VOLUNTEER_OFFERED',
        actorId: actor.accountId,
        subjectType: 'VolunteerAssignment',
        subjectId: offer.id,
        safeAfter: {
          missionId,
          membershipId: dto.membershipId,
          status: 'OFFERED',
        },
      },
      notify: [await this.offered(offer.id)],
    });

    return this.missionService.getMissionAs(
      MissionService.viewerOf(actor),
      missionId,
    );
  }

  /** The signed-in volunteer's own offers and missions; without a status, the open ones. */
  async listMine(
    auth: AuthenticatedSession,
    query: ListMyVolunteerAssignmentsQueryDto,
  ): Promise<ListMyVolunteerAssignmentsResponseDto> {
    const statuses = query.status ? [query.status] : OPEN_OFFER;
    const { items, total } = await this.repository.findManyForVolunteer(
      auth.accountId,
      statuses,
      query,
    );
    return {
      items: items.map(toMyVolunteerAssignment),
      total,
      limit: query.limit,
      offset: query.offset,
    };
  }

  /**
   * The offered volunteer accepts. The first acceptance starts the mission (CREATED → IN_PROGRESS). A
   * people-based portion takes at most its head count: the commitment is locked before counting, so two
   * acceptances at once can't overfill it.
   */
  @Transactional()
  async accept(
    auth: AuthenticatedSession,
    offerId: string,
  ): Promise<MyVolunteerAssignmentDto> {
    const before = await this.findOwnOffer(auth, offerId);
    const unlocked = await this.repository.findVolunteerCapacity(
      before.missionId,
    );
    if (!unlocked) throw new NotFoundException('Offer not found');
    await this.repository.lockCommitment(unlocked.commitmentId);

    // Read again under the lock: the mission may have been cancelled, completed or filled meanwhile.
    const offer = await this.findOwnOffer(auth, offerId);
    this.assertOpen(offer);
    const capacity = await this.repository.findVolunteerCapacity(
      offer.missionId,
    );
    if (capacity?.cap != null && capacity.accepted >= capacity.cap)
      throw new ConflictException(FULL);

    if (!(await this.repository.acceptOfferIfOffered(offerId)))
      throw new ConflictException('This offer was already answered');
    const missionStarted = await this.repository.startIfCreated(
      offer.missionId,
    );

    await this.domainEvents.emit({
      log: {
        action: 'VOLUNTEER_ACCEPTED',
        actorId: auth.accountId,
        subjectType: 'VolunteerAssignment',
        subjectId: offerId,
        safeBefore: { status: 'OFFERED' },
        safeAfter: { status: 'ACCEPTED', missionStarted },
      },
      notify: [await this.answered('VOLUNTEER_ACCEPTED', offerId)],
    });

    return this.view(offerId);
  }

  @Transactional()
  async decline(
    auth: AuthenticatedSession,
    offerId: string,
  ): Promise<MyVolunteerAssignmentDto> {
    this.assertOpen(await this.findOwnOffer(auth, offerId));
    if (!(await this.repository.declineOfferIfOffered(offerId)))
      throw new ConflictException('This offer was already answered');

    await this.domainEvents.emit({
      log: {
        action: 'VOLUNTEER_DECLINED',
        actorId: auth.accountId,
        subjectType: 'VolunteerAssignment',
        subjectId: offerId,
        safeBefore: { status: 'OFFERED' },
        safeAfter: { status: 'DECLINED' },
      },
      notify: [await this.answered('VOLUNTEER_DECLINED', offerId)],
    });

    return this.view(offerId);
  }

  // ── Notices ──

  private async offered(offerId: string): Promise<NotifySpecInput> {
    const o = await this.notices.volunteerOffer(offerId);
    return {
      type: 'VOLUNTEER_OFFERED',
      to: [recipients.account(o.volunteerAccountId)],
      subjectType: 'Mission',
      subjectId: o.missionId,
      params: {
        itemDescription: o.itemDescription,
        requestTitle: o.requestTitle,
        quantity: o.quantity,
        unit: o.unit,
        organizationName: o.contributorName,
      },
    };
  }

  // The offering organization's coordinators: after a decline, they offer it to someone else.
  private async answered(
    type: 'VOLUNTEER_ACCEPTED' | 'VOLUNTEER_DECLINED',
    offerId: string,
  ): Promise<NotifySpecInput> {
    const o = await this.notices.volunteerOffer(offerId);
    return {
      type,
      to: [recipients.coordinators(o.contributorOrganizationId)],
      subjectType: 'Mission',
      subjectId: o.missionId,
      params: {
        itemDescription: o.itemDescription,
        volunteerName: o.volunteerName,
      },
    };
  }

  /** One of the volunteer's own offers, for a live push; null for anyone else's. */
  async getMine(
    auth: AuthenticatedSession,
    offerId: string,
  ): Promise<MyVolunteerAssignmentDto | null> {
    const offer = await this.repository.findOffer(offerId);
    if (!offer || offer.membership.accountId !== auth.accountId) return null;
    return this.view(offerId);
  }

  // Someone else's offer, or one for a membership that is no longer active, is 404.
  private async findOwnOffer(auth: AuthenticatedSession, offerId: string) {
    const offer = await this.repository.findOffer(offerId);
    if (
      !offer ||
      offer.membership.accountId !== auth.accountId ||
      offer.membership.status !== MembershipStatus.ACTIVE
    ) {
      throw new NotFoundException('Offer not found');
    }
    return offer;
  }

  private assertOpen(offer: {
    status: VolunteerAssignmentStatus;
    mission: { status: MissionStatus };
  }): void {
    if (offer.status !== VolunteerAssignmentStatus.OFFERED)
      throw new ConflictException('This offer was already answered');
    if (!OPEN_MISSION.includes(offer.mission.status))
      throw new ConflictException('This mission is no longer open');
  }

  private async view(offerId: string): Promise<MyVolunteerAssignmentDto> {
    const offer = await this.repository.findMyAssignment(offerId);
    if (!offer) throw new NotFoundException('Offer not found');
    return toMyVolunteerAssignment(offer);
  }
}
