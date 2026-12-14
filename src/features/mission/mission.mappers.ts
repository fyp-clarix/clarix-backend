import type { MediaUrl } from '../storage/storage.service.js';
import type {
  MissionResponseDto,
  MissionViewerDto,
} from './dto/mission-response.dto.js';
import { volunteerCapOf, type MissionView } from './mission.repository.js';
import { eventOf } from '../request/request-event.js';

const proofUrl = (missionId: string, proofId: string) =>
  `/api/v1/missions/${missionId}/proofs/${proofId}`;

export function toMissionResponse(
  view: MissionView,
  media: MediaUrl,
  viewer: MissionViewerDto,
): MissionResponseDto {
  const { commitment } = view;
  const { item, contributorOrganization: org, declaration } = commitment;
  const { request } = item;
  const origin =
    commitment.assignment?.stockContribution.inventory.location ?? null;

  return {
    id: view.id,
    status: view.status,
    eventId: eventOf(request.eventId),
    event: eventOf(request.event),
    contributor: {
      id: org.id,
      name: org.name,
      logoUrl: media(org.logoKey),
    },
    commitment: {
      id: commitment.id,
      status: commitment.status,
      acceptedQuantity: commitment.acceptedQuantity.toString(),
      cancelledAt: commitment.cancelledAt?.toISOString() ?? null,
      cancellationReason: commitment.cancellationReason,
    },
    volunteerCap: volunteerCapOf(item.unit, commitment.acceptedQuantity),
    item: {
      id: item.id,
      description: item.description,
      unit: item.unit,
      category: item.category,
    },
    // Only what the DTO declares: the submitter and requesting organization ids stay internal.
    request: {
      id: request.id,
      title: request.title,
      location: {
        ...request.location,
        latitude: request.location.latitude.toNumber(),
        longitude: request.location.longitude.toNumber(),
      },
    },
    origin: origin && {
      ...origin,
      latitude: origin.latitude.toNumber(),
      longitude: origin.longitude.toNumber(),
    },
    volunteers: view.volunteerAssignments.map((v) => ({
      id: v.id,
      membershipId: v.membershipId,
      displayName: v.membership.account.displayName,
      avatarUrl: media(v.membership.account.avatarKey),
      status: v.status,
      offeredAt: v.offeredAt.toISOString(),
      acceptedAt: v.acceptedAt?.toISOString() ?? null,
    })),
    completion: declaration
      ? {
          submittedAt: declaration.submittedAt.toISOString(),
          claimedQuantity: declaration.claimedQuantity.toString(),
          photoCount: declaration.proofs.length,
          photos: viewer.canSeePhotos
            ? declaration.proofs.map((p) => ({
                id: p.id,
                url: proofUrl(view.id, p.id),
              }))
            : [],
          label: 'contributor-submitted' as const,
        }
      : null,
    createdAt: view.createdAt.toISOString(),
    completedAt: commitment.completedAt?.toISOString() ?? null,
    viewer,
  };
}
