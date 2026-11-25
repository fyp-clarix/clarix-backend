import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Transactional } from '@nestjs-cls/transactional';
import { CommitmentStatus, MembershipRole, MissionStatus, VolunteerAssignmentStatus } from '../../generated/prisma/enums.js';
import { ActivityLogService } from '../activity-log/activity-log.service.js';
import type { AuthenticatedSession } from '../auth/session/session.types.js';
import { MembershipService } from '../organization/membership/membership.service.js';
import { ProofStorageService, type StoredProof } from '../storage/proof-storage.service.js';
import { StorageService } from '../storage/storage.service.js';
import type { StoredObject } from '../storage/storage.types.js';
import type { CancelCommitmentDto } from './dto/cancel-commitment.dto.js';
import type { ListMissionsQueryDto, ListMissionsResponseDto, MissionResponseDto } from './dto/mission-response.dto.js';
import { toMissionResponse } from './mission.mappers.js';
import { MissionRepository, type MissionView } from './mission.repository.js';

const MAX_PROOF_PHOTOS = 5;
const OPEN_MISSION: MissionStatus[] = [MissionStatus.CREATED, MissionStatus.IN_PROGRESS];
// Members of the requesting organization who manage its requests, and so may cancel a portion of one.
const REQUEST_MANAGERS: MembershipRole[] = [MembershipRole.ORG_ADMIN, MembershipRole.LEAD_COORDINATOR, MembershipRole.COORDINATOR];
const COORDINATORS: MembershipRole[] = [MembershipRole.LEAD_COORDINATOR, MembershipRole.COORDINATOR];

// What the signed-in account may do with one mission.
type MissionAccess = { canSee: boolean; canSeePhotos: boolean; canCancel: boolean };

@Injectable()
export class MissionService {
  constructor(
    private readonly repository: MissionRepository,
    private readonly membershipService: MembershipService,
    private readonly proofStorageService: ProofStorageService,
    private readonly storageService: StorageService,
    private readonly activityLogService: ActivityLogService,
  ) {}

  /** One mission, for anyone linked to it. Anyone else gets 404, so the response doesn't reveal it exists. */
  async getMission(auth: AuthenticatedSession, missionId: string): Promise<MissionResponseDto> {
    const mission = await this.repository.findMission(missionId);
    const access = mission && (await this.access(auth, mission));
    if (!mission || !access?.canSee) throw new NotFoundException('Mission not found');
    return toMissionResponse(mission, this.storageService.media, access.canSeePhotos);
  }

  /** The contributing organization's missions; @OrgRoles has checked membership, and its members may see the proof. */
  async listForOrganization(organizationId: string, query: ListMissionsQueryDto): Promise<ListMissionsResponseDto> {
    const statuses = query.status ? [query.status] : OPEN_MISSION;
    const { items, total } = await this.repository.findManyForOrganization(organizationId, statuses, query);
    return {
      items: items.map((mission) => toMissionResponse(mission, this.storageService.media, true)),
      total,
      limit: query.limit,
      offset: query.offset,
    };
  }

  /**
   * One of the mission's accepted volunteers marks it complete with 1–5 photos. The photos are stored
   * before the transaction (a slow upload shouldn't hold the commitment lock) and discarded if it fails.
   * The commitment is completed only while still ACTIVE, so completion and cancellation can't both win.
   */
  async complete(auth: AuthenticatedSession, missionId: string, photos: Buffer[]): Promise<MissionResponseDto> {
    if (photos.length < 1 || photos.length > MAX_PROOF_PHOTOS) throw new BadRequestException(`Attach 1 to ${MAX_PROOF_PHOTOS} photos`);

    const mission = await this.repository.findMission(missionId);
    if (!mission) throw new NotFoundException('Mission not found');
    if (mission.status !== MissionStatus.IN_PROGRESS) throw new ConflictException('Only a mission in progress can be completed');
    if (!(await this.repository.isAcceptedVolunteer(missionId, auth.accountId))) {
      throw new ForbiddenException("Only one of the mission's accepted volunteers can complete it");
    }

    const proofs = await this.storeProofs(photos);
    try {
      await this.completeMission(auth.accountId, mission, proofs);
    } catch (error) {
      await this.discardProofs(proofs);
      throw error;
    }

    // The completer is an accepted volunteer, who may always see the proof.
    return toMissionResponse(await this.findOrThrow(missionId), this.storageService.media, true);
  }

  /**
   * Cancels an unfinished portion: the stock goes back to the event contribution once, and the item's need
   * reopens. Allowed for the requester, a LEAD_COORDINATOR of the event's lead organization, and a
   * LEAD_COORDINATOR or COORDINATOR of the contributing organization. A portion already completed stays completed.
   */
  @Transactional()
  async cancel(auth: AuthenticatedSession, missionId: string, dto: CancelCommitmentDto): Promise<MissionResponseDto> {
    const mission = await this.repository.findMission(missionId);
    const access = mission && (await this.access(auth, mission));
    if (!mission || !access?.canSee) throw new NotFoundException('Mission not found');
    if (!access.canCancel) throw new ForbiddenException('Only the requester, the event lead or the contributing organization can cancel this portion');

    const { commitment } = mission;
    await this.repository.lockCommitment(commitment.id);
    const cancelled = await this.repository.cancel({ commitmentId: commitment.id, missionId, cancelledById: auth.accountId, reason: dto.reason });
    if (!cancelled) {
      // Read again under the lock: completion may have got there first.
      const current = await this.findOrThrow(missionId);
      throw new ConflictException(
        current.commitment.status === CommitmentStatus.COMPLETED ? 'This portion was already completed' : 'This portion was already cancelled',
      );
    }
    await this.repository.closeOpenOffers(missionId);

    await this.activityLogService.record({
      action: 'COMMITMENT_CANCELLED',
      actorId: auth.accountId,
      subjectType: 'Commitment',
      subjectId: commitment.id,
      reason: dto.reason,
      safeBefore: { status: 'ACTIVE' },
      safeAfter: { status: 'CANCELLED', missionId, cancelledQuantity: commitment.acceptedQuantity.toString() },
    });

    return toMissionResponse(await this.findOrThrow(missionId), this.storageService.media, access.canSeePhotos);
  }

  /** One proof photo, streamed after the same check that decides who gets the photo ids. */
  async openProof(auth: AuthenticatedSession, missionId: string, proofId: string): Promise<StoredObject> {
    const mission = await this.repository.findMission(missionId);
    const access = mission && (await this.access(auth, mission));
    if (!mission || !access?.canSeePhotos) throw new NotFoundException('Proof not found');

    const proof = await this.repository.findProof(missionId, proofId);
    const object = proof && (await this.proofStorageService.open(proof.privateObjectRef));
    if (!object) throw new NotFoundException('Proof not found');
    return object;
  }

  @Transactional()
  private async completeMission(actorId: string, mission: MissionView, proofs: StoredProof[]): Promise<void> {
    const { commitment } = mission;
    await this.repository.lockCommitment(commitment.id);

    const completed = await this.repository.complete({
      commitmentId: commitment.id,
      missionId: mission.id,
      submittedById: actorId,
      claimedQuantity: commitment.acceptedQuantity,
      proofs,
    });
    if (!completed) throw new ConflictException('This portion was already completed or cancelled');

    const { itemMet } = await this.repository.markTargetMet(commitment.item.id);
    // The mission is over: offers nobody answered can't be accepted any more.
    await this.repository.closeOpenOffers(mission.id);

    await this.activityLogService.record({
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
    });
  }

  /**
   * Who sees the mission: the system admin, the requester (its submitter, or any member of the requesting
   * organization), the contributing organization, the event's lead organization, and the volunteers offered it.
   * Who sees the proof photos (2026-11-25): the system admin, the requester, the contributing organization and
   * the accepted volunteers. Everyone else learns only that proof exists.
   */
  private async access(auth: AuthenticatedSession, mission: MissionView): Promise<MissionAccess> {
    if (auth.platformRole === 'SYSTEM_ADMIN') return { canSee: true, canSeePhotos: true, canCancel: false };

    const { request } = mission.commitment.item;
    const membership = await this.membershipService.findActiveByAccountId(auth.accountId);
    const inOrganization = (organizationId: string | null, roles?: MembershipRole[]): boolean =>
      membership !== null && membership.organizationId === organizationId && (!roles || roles.includes(membership.role));

    const isSubmitter = request.submittedById === auth.accountId;
    const isRequester = isSubmitter || inOrganization(request.requestingOrganizationId);
    const contributorId = mission.commitment.contributorOrganization.id;
    const isContributor = inOrganization(contributorId);
    const mine = mission.volunteerAssignments.filter((v) => v.membership.account.id === auth.accountId);
    const isAcceptedVolunteer = mine.some((v) => v.status === VolunteerAssignmentStatus.ACCEPTED);

    // Only an organization member can belong to the lead, so a member without one skips the lookup.
    const leadId = membership ? await this.repository.findEventLeadOrganizationId(request.eventId) : null;
    const isLead = inOrganization(leadId);

    return {
      canSee: isRequester || isContributor || isLead || mine.length > 0,
      canSeePhotos: isRequester || isContributor || isAcceptedVolunteer,
      canCancel:
        isSubmitter ||
        inOrganization(request.requestingOrganizationId, REQUEST_MANAGERS) ||
        inOrganization(leadId, [MembershipRole.LEAD_COORDINATOR]) ||
        inOrganization(contributorId, COORDINATORS),
    };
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
      for (const photo of photos) stored.push(await this.proofStorageService.store(photo));
    } catch (error) {
      await this.discardProofs(stored);
      throw error;
    }
    return stored;
  }

  private async discardProofs(proofs: StoredProof[]): Promise<void> {
    await Promise.all(proofs.map((proof) => this.proofStorageService.discard(proof.privateObjectRef)));
  }
}
