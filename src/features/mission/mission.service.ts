import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Transactional } from '@nestjs-cls/transactional';
import {
  CommitmentStatus,
  MembershipRole,
  MissionStatus,
  VolunteerAssignmentStatus,
} from '../../generated/prisma/enums.js';
import { DomainEventService } from '../domain-event/domain-event.service.js';
import { NoticeContext } from '../notification/notice-context.js';
import type { NotifySpecInput } from '../notification/notification.service.js';
import { recipients } from '../notification/recipients.js';
import { targetsMet } from '../request/request.notices.js';
import type { AuthenticatedSession } from '../auth/session/session.types.js';
import { MembershipService } from '../organization/membership/membership.service.js';
import type { ActiveMembership } from '../organization/membership/membership.types.js';
import {
  ProofStorageService,
  type StoredProof,
} from '../storage/proof-storage.service.js';
import { StorageService } from '../storage/storage.service.js';
import type { StoredObject } from '../storage/storage.types.js';
import type { CancelCommitmentDto } from './dto/cancel-commitment.dto.js';
import type { ItemPortionsDto } from './dto/mission-response.dto.js';
import type {
  ListMissionsQueryDto,
  ListMissionsResponseDto,
  MissionResponseDto,
  MissionViewerDto,
  RequestMissionsResponseDto,
} from './dto/mission-response.dto.js';
import { toMissionResponse } from './mission.mappers.js';
import { MissionRepository, type MissionView } from './mission.repository.js';
import { eventOf } from '../request/request-event.js';
import { roleAllows } from '../organization/membership/membership.roles.js';

const MAX_PROOF_PHOTOS = 5;
const OPEN_MISSION: MissionStatus[] = [
  MissionStatus.CREATED,
  MissionStatus.IN_PROGRESS,
];
const OPEN_OFFER: VolunteerAssignmentStatus[] = [
  VolunteerAssignmentStatus.OFFERED,
  VolunteerAssignmentStatus.ACCEPTED,
];
// Members of the requesting organization who manage its requests, and so may cancel a portion of one.
const REQUEST_MANAGERS: MembershipRole[] = [
  MembershipRole.ORG_ADMIN,
  MembershipRole.LEAD_COORDINATOR,
  MembershipRole.COORDINATOR,
];
const COORDINATORS: MembershipRole[] = [
  MembershipRole.LEAD_COORDINATOR,
  MembershipRole.COORDINATOR,
];

/** Who is asking, worked out once per request: the account and its one active membership, if any. */
export type MissionViewer = {
  accountId: string;
  isAdmin: boolean;
  membership: { organizationId: string; role: MembershipRole } | null;
};

// What the viewer may do with one mission. mayCancel is the permission alone; the response's canCancel
// also needs the portion to be unfinished, which the route reports as 409 rather than 403.
type MissionAccess = Omit<MissionViewerDto, 'canCancel'> & {
  canSee: boolean;
  mayCancel: boolean;
};

// The lead organization of each event already looked up while answering one request.
type LeadCache = Map<string, string | null>;

@Injectable()
export class MissionService {
  constructor(
    private readonly repository: MissionRepository,
    private readonly membershipService: MembershipService,
    private readonly proofStorageService: ProofStorageService,
    private readonly storageService: StorageService,
    private readonly domainEvents: DomainEventService,
    private readonly notices: NoticeContext,
  ) {}

  /** The viewer behind a session. */
  async viewerFor(auth: AuthenticatedSession): Promise<MissionViewer> {
    const membership =
      auth.platformRole === 'SYSTEM_ADMIN'
        ? null
        : await this.membershipService.findActiveByAccountId(auth.accountId);
    return {
      accountId: auth.accountId,
      isAdmin: auth.platformRole === 'SYSTEM_ADMIN',
      membership: membership && {
        organizationId: membership.organizationId,
        role: membership.role,
      },
    };
  }

  /** The viewer behind an @OrgRoles route, whose guard already loaded the membership. */
  static viewerOf(actor: ActiveMembership): MissionViewer {
    return {
      accountId: actor.accountId,
      isAdmin: false,
      membership: { organizationId: actor.organizationId, role: actor.role },
    };
  }

  /** One mission, for anyone linked to it. Anyone else gets 404, so the response doesn't reveal it exists. */
  async getMission(
    auth: AuthenticatedSession,
    missionId: string,
  ): Promise<MissionResponseDto> {
    return this.getMissionAs(await this.viewerFor(auth), missionId);
  }

  /** As getMission, for a viewer already known (also used after a volunteer offer). */
  async getMissionAs(
    viewer: MissionViewer,
    missionId: string,
  ): Promise<MissionResponseDto> {
    const mission = await this.repository.findMission(missionId);
    const access = mission && (await this.access(viewer, mission));
    if (!mission || !access?.canSee)
      throw new NotFoundException('Mission not found');
    return this.present(mission, access);
  }

  /** The mission's request item split into its portions, for whoever may see the mission; this one is marked. */
  async getItemPortions(
    auth: AuthenticatedSession,
    missionId: string,
  ): Promise<ItemPortionsDto> {
    const viewer = await this.viewerFor(auth);
    const mission = await this.repository.findMission(missionId);
    const access = mission && (await this.access(viewer, mission));
    if (!mission || !access?.canSee)
      throw new NotFoundException('Mission not found');
    const rows = await this.repository.findItemPortions(
      mission.commitment.item.id,
    );
    return {
      target: rows[0]?.item.targetQuantity.toString() ?? '0',
      unit: mission.commitment.item.unit,
      items: rows.map((r) => ({
        commitmentId: r.id,
        quantity: r.acceptedQuantity.minus(r.cancelledQuantity).toString(),
        state:
          r.status === CommitmentStatus.COMPLETED
            ? ('DONE' as const)
            : ('ON_THE_WAY' as const),
        mine: r.id === mission.commitment.id,
        organization: r.contributorOrganization,
      })),
    };
  }

  /** The contributing organization's missions; @OrgRoles has checked membership. Without a status, the open ones. */
  async listForOrganization(
    actor: ActiveMembership,
    query: ListMissionsQueryDto,
  ): Promise<ListMissionsResponseDto> {
    const { items, total } = await this.repository.findManyForOrganization(
      actor.organizationId,
      this.statuses(query),
      query,
    );
    return {
      items: await this.presentAll(MissionService.viewerOf(actor), items),
      total,
      limit: query.limit,
      offset: query.offset,
    };
  }

  /** Every portion in an event, for any member of its lead organization. Without a status, the open ones. */
  // The event's missions: every one for its lead organization; since 2026-12-14, an organization taking part sees its
  // own there too (its event workdesk's mission map). Anyone else is refused.
  async listForEvent(
    actor: ActiveMembership,
    eventId: string,
    query: ListMissionsQueryDto,
  ): Promise<ListMissionsResponseDto> {
    const event = await this.repository.findEventLead(eventId);
    if (!event) throw new NotFoundException('Event not found');
    const isLead = event.leadOrganizationId === actor.organizationId;
    if (
      !isLead &&
      !(await this.repository.takesPart(eventId, actor.organizationId))
    ) {
      throw new ForbiddenException(
        "Your organization isn't taking part in this event",
      );
    }

    const { items, total } = await this.repository.findManyForEvent(
      eventId,
      this.statuses(query),
      query,
      isLead ? undefined : actor.organizationId,
    );
    const leads: LeadCache = new Map([[eventId, event.leadOrganizationId]]);
    return {
      items: await this.presentAll(
        MissionService.viewerOf(actor),
        items,
        leads,
      ),
      total,
      limit: query.limit,
      offset: query.offset,
    };
  }

  /**
   * Every portion of a request, in any state, for whoever may see the request: the system admin, the
   * submitter of a member request, or any member of the requesting organization. Anyone else gets 404.
   */
  async listForRequest(
    auth: AuthenticatedSession,
    requestId: string,
  ): Promise<RequestMissionsResponseDto> {
    const request = await this.repository.findRequestOwner(requestId);
    const viewer = await this.viewerFor(auth);
    const canSee =
      request !== null &&
      (viewer.isAdmin ||
        (request.requestingOrganizationId
          ? viewer.membership?.organizationId ===
            request.requestingOrganizationId
          : request.submittedById === viewer.accountId));
    if (!canSee) throw new NotFoundException('Request not found');

    return {
      items: await this.presentAll(
        viewer,
        await this.repository.findManyForRequest(requestId),
      ),
    };
  }

  /**
   * One of the mission's accepted volunteers marks it complete with 1–5 photos. The photos are stored
   * before the transaction (a slow upload shouldn't hold the commitment lock) and discarded if it fails.
   * The commitment is completed only while still ACTIVE, so completion and cancellation can't both win.
   */
  async complete(
    auth: AuthenticatedSession,
    missionId: string,
    photos: Buffer[],
  ): Promise<MissionResponseDto> {
    if (photos.length < 1 || photos.length > MAX_PROOF_PHOTOS)
      throw new BadRequestException(`Attach 1 to ${MAX_PROOF_PHOTOS} photos`);

    const mission = await this.repository.findMission(missionId);
    if (!mission) throw new NotFoundException('Mission not found');
    if (mission.status !== MissionStatus.IN_PROGRESS)
      throw new ConflictException(
        'Only a mission in progress can be completed',
      );
    if (
      !(await this.repository.isAcceptedVolunteer(missionId, auth.accountId))
    ) {
      throw new ForbiddenException(
        "Only one of the mission's accepted volunteers can complete it",
      );
    }

    const proofs = await this.storeProofs(photos);
    try {
      await this.completeMission(auth.accountId, mission, proofs);
    } catch (error) {
      await this.discardProofs(proofs);
      throw error;
    }

    return this.getMission(auth, missionId);
  }

  /**
   * Cancels an unfinished portion: the stock goes back to the event contribution once, and the item's need
   * reopens. Allowed for the requester, a LEAD_COORDINATOR of the event's lead organization, and a
   * LEAD_COORDINATOR or COORDINATOR of the contributing organization. A portion already completed stays completed.
   */
  @Transactional()
  async cancel(
    auth: AuthenticatedSession,
    missionId: string,
    dto: CancelCommitmentDto,
  ): Promise<MissionResponseDto> {
    const viewer = await this.viewerFor(auth);
    const mission = await this.repository.findMission(missionId);
    const access = mission && (await this.access(viewer, mission));
    if (!mission || !access?.canSee)
      throw new NotFoundException('Mission not found');
    if (!access.mayCancel)
      throw new ForbiddenException(
        'Only the requester, the event lead or the contributing organization can cancel this portion',
      );

    const { commitment } = mission;
    await this.repository.lockCommitment(commitment.id);
    const cancelled = await this.repository.cancel({
      commitmentId: commitment.id,
      missionId,
      cancelledById: auth.accountId,
      reason: dto.reason,
    });
    if (!cancelled) {
      // Read again under the lock: completion may have got there first.
      const current = await this.findOrThrow(missionId);
      throw new ConflictException(
        current.commitment.status === CommitmentStatus.COMPLETED
          ? 'This portion was already completed'
          : 'This portion was already cancelled',
      );
    }
    await this.repository.closeOpenOffers(missionId);

    await this.domainEvents.emit({
      log: {
        action: 'COMMITMENT_CANCELLED',
        actorId: auth.accountId,
        subjectType: 'Commitment',
        subjectId: commitment.id,
        reason: dto.reason,
        safeBefore: { status: 'ACTIVE' },
        safeAfter: {
          status: 'CANCELLED',
          missionId,
          cancelledQuantity: commitment.acceptedQuantity.toString(),
        },
      },
      notify: await this.cancelledNotices(missionId),
    });

    return this.getMissionAs(viewer, missionId);
  }

  /** One proof photo, streamed after the same check that decides who gets the photo ids. */
  async openProof(
    auth: AuthenticatedSession,
    missionId: string,
    proofId: string,
  ): Promise<StoredObject> {
    const mission = await this.repository.findMission(missionId);
    const access =
      mission && (await this.access(await this.viewerFor(auth), mission));
    if (!mission || !access?.canSeePhotos)
      throw new NotFoundException('Proof not found');

    const proof = await this.repository.findProof(missionId, proofId);
    const object =
      proof && (await this.proofStorageService.open(proof.privateObjectRef));
    if (!object) throw new NotFoundException('Proof not found');
    return object;
  }

  /**
   * One proof photo for the delivery evidence review (2026-12-14), on the agents' service route only: no viewer, so
   * the route's service token is the check. Only a completed mission's proof; never its storage reference.
   */
  async openProofForReview(
    missionId: string,
    proofId: string,
  ): Promise<StoredObject> {
    const mission = await this.repository.findMission(missionId);
    if (!mission || mission.status !== MissionStatus.COMPLETED)
      throw new NotFoundException('Proof not found');
    const proof = await this.repository.findProof(missionId, proofId);
    const object =
      proof && (await this.proofStorageService.open(proof.privateObjectRef));
    if (!object) throw new NotFoundException('Proof not found');
    return object;
  }

  @Transactional()
  private async completeMission(
    actorId: string,
    mission: MissionView,
    proofs: StoredProof[],
  ): Promise<void> {
    const { commitment } = mission;
    await this.repository.lockCommitment(commitment.id);

    const completed = await this.repository.complete({
      commitmentId: commitment.id,
      missionId: mission.id,
      submittedById: actorId,
      claimedQuantity: commitment.acceptedQuantity,
      proofs,
    });
    if (!completed)
      throw new ConflictException(
        'This portion was already completed or cancelled',
      );

    const { itemMet, requestMet } = await this.repository.markTargetMet(
      commitment.item.id,
    );
    // The mission is over: offers nobody answered can't be accepted any more.
    await this.repository.closeOpenOffers(mission.id);

    await this.domainEvents.emit({
      log: {
        action: 'MISSION_COMPLETED',
        actorId,
        subjectType: 'Commitment',
        subjectId: commitment.id,
        safeBefore: { status: 'ACTIVE' },
        safeAfter: {
          status: 'COMPLETED',
          missionId: mission.id,
          claimedQuantity: commitment.acceptedQuantity.toString(),
          proofSha256: proofs.map((proof) => proof.sha256),
          itemTargetMet: itemMet,
        },
      },
      notify: await this.completedNotices(
        mission.id,
        proofs.length,
        itemMet,
        requestMet,
      ),
    });
  }

  // ── Notices ──

  // Everyone with a stake in the portion hears it is done; the acting volunteer is left out by DomainEventService.
  private async completedNotices(
    missionId: string,
    photoCount: number,
    itemMet: boolean,
    requestMet: boolean,
  ): Promise<NotifySpecInput[]> {
    const m = await this.notices.mission(missionId);
    return [
      {
        type: 'MISSION_COMPLETED',
        to: [
          recipients.requester(m.requester),
          ...recipients.lead(m.leadOrganizationId),
          recipients.coordinators(m.contributorOrganizationId),
          ...m.volunteerAccountIds.map(recipients.account),
        ],
        subjectType: 'Mission',
        subjectId: missionId,
        params: {
          itemDescription: m.itemDescription,
          requestTitle: m.requestTitle,
          quantity: m.quantity,
          unit: m.unit,
          organizationName: m.contributorName,
          photoCount,
        },
      },
      ...targetsMet(m, itemMet, requestMet),
    ];
  }

  // The requester, contributor and volunteers learn the portion is off; the lead must find the quantity again.
  private async cancelledNotices(
    missionId: string,
  ): Promise<NotifySpecInput[]> {
    const m = await this.notices.mission(missionId);
    const portion = {
      itemDescription: m.itemDescription,
      requestTitle: m.requestTitle,
      quantity: m.quantity,
      unit: m.unit,
    };
    const notices: NotifySpecInput[] = [
      {
        type: 'MISSION_CANCELLED',
        to: [
          recipients.requester(m.requester),
          recipients.coordinators(m.contributorOrganizationId),
          ...m.volunteerAccountIds.map(recipients.account),
        ],
        subjectType: 'Mission',
        subjectId: missionId,
        params: { ...portion, organizationName: m.contributorName },
      },
    ];
    const lead = recipients.lead(m.leadOrganizationId);
    if (lead.length > 0)
      notices.push({
        type: 'ALLOCATION_REOPENED',
        to: lead,
        subjectType: 'AidRequest',
        subjectId: m.requestId,
        params: portion,
      });
    return notices;
  }

  /**
   * Who sees the mission: the system admin, the requester (its submitter, or any member of the requesting
   * organization), the contributing organization, the event's lead organization, and the volunteers offered it.
   * Who sees the proof photos (2026-11-25): the system admin, the requester, the contributing organization and
   * the accepted volunteers. Everyone else learns only that proof exists.
   */
  private async access(
    viewer: MissionViewer,
    mission: MissionView,
    leads: LeadCache = new Map(),
  ): Promise<MissionAccess> {
    const { commitment } = mission;
    const { request } = commitment.item;
    const myOffer = mission.volunteerAssignments.find(
      (v) =>
        v.membership.account.id === viewer.accountId &&
        OPEN_OFFER.includes(v.status),
    );
    const offered = mission.volunteerAssignments.some(
      (v) => v.membership.account.id === viewer.accountId,
    );
    const isAcceptedVolunteer =
      myOffer?.status === VolunteerAssignmentStatus.ACCEPTED;
    const base = {
      myOffer: myOffer ? { id: myOffer.id, status: myOffer.status } : null,
      canComplete:
        isAcceptedVolunteer && mission.status === MissionStatus.IN_PROGRESS,
    };
    if (viewer.isAdmin)
      return {
        ...base,
        canSee: true,
        canSeePhotos: true,
        mayCancel: false,
        canOffer: false,
      };

    const { membership } = viewer;
    const inOrganization = (
      organizationId: string | null,
      roles?: MembershipRole[],
    ): boolean =>
      membership !== null &&
      membership.organizationId === organizationId &&
      (!roles || roleAllows(membership.role, roles));

    const isSubmitter = request.submittedById === viewer.accountId;
    const isRequester =
      isSubmitter || inOrganization(request.requestingOrganizationId);
    const contributorId = commitment.contributorOrganization.id;
    const isContributor = inOrganization(contributorId);

    // Only an organization member can belong to the lead, so a viewer without one skips the lookup.
    const leadId = membership
      ? await this.leadOf(eventOf(request.eventId), leads)
      : null;
    const isLead = inOrganization(leadId);

    return {
      ...base,
      canSee: isRequester || isContributor || isLead || offered,
      canSeePhotos: isRequester || isContributor || isAcceptedVolunteer,
      mayCancel:
        isSubmitter ||
        inOrganization(request.requestingOrganizationId, REQUEST_MANAGERS) ||
        inOrganization(leadId, [MembershipRole.LEAD_COORDINATOR]) ||
        inOrganization(contributorId, COORDINATORS),
      canOffer:
        inOrganization(contributorId, COORDINATORS) &&
        OPEN_MISSION.includes(mission.status),
    };
  }

  private present(
    mission: MissionView,
    { canSee: _canSee, mayCancel, ...access }: MissionAccess,
  ): MissionResponseDto {
    const canCancel =
      mayCancel && mission.commitment.status === CommitmentStatus.ACTIVE;
    return toMissionResponse(mission, this.storageService.media, {
      ...access,
      canCancel,
    });
  }

  // Missions the viewer was already allowed to list, each with its own viewer flags.
  private async presentAll(
    viewer: MissionViewer,
    missions: MissionView[],
    leads: LeadCache = new Map(),
  ): Promise<MissionResponseDto[]> {
    return Promise.all(
      missions.map(async (mission) =>
        this.present(mission, await this.access(viewer, mission, leads)),
      ),
    );
  }

  private async leadOf(
    eventId: string,
    leads: LeadCache,
  ): Promise<string | null> {
    if (!leads.has(eventId))
      leads.set(
        eventId,
        (await this.repository.findEventLead(eventId))?.leadOrganizationId ??
          null,
      );
    return leads.get(eventId) ?? null;
  }

  private statuses(query: ListMissionsQueryDto): MissionStatus[] {
    return query.status ? [query.status] : OPEN_MISSION;
  }

  private async findOrThrow(missionId: string): Promise<MissionView> {
    const mission = await this.repository.findMission(missionId);
    if (!mission) throw new NotFoundException('Mission not found');
    return mission;
  }

  // One at a time, so a bad photo stops before the rest upload; any already stored are removed again.
  private async storeProofs(photos: Buffer[]): Promise<StoredProof[]> {
    const stored: StoredProof[] = [];
    try {
      for (const photo of photos)
        stored.push(await this.proofStorageService.store(photo));
    } catch (error) {
      await this.discardProofs(stored);
      throw error;
    }
    return stored;
  }

  private async discardProofs(proofs: StoredProof[]): Promise<void> {
    await Promise.all(
      proofs.map((proof) =>
        this.proofStorageService.discard(proof.privateObjectRef),
      ),
    );
  }
}
