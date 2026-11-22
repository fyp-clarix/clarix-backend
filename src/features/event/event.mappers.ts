import type { EventDetailResponseDto } from './dto/event-detail-response.dto.js';
import type { EventResponseDto } from './dto/event-response.dto.js';
import type { ParticipationResponseDto } from './dto/participation-response.dto.js';
import type { EventDetailView, EventView, ParticipationView } from './event.repository.js';

// Prisma returns Dates and Decimals; the API sends ISO strings and exact decimal strings.

export function toEventResponse({ createdAt, ...event }: EventView): EventResponseDto {
  return { ...event, createdAt: createdAt.toISOString() };
}

export function toParticipationResponse({ invitedAt, acceptedAt, ...participation }: ParticipationView): ParticipationResponseDto {
  return { ...participation, invitedAt: invitedAt.toISOString(), acceptedAt: acceptedAt?.toISOString() ?? null };
}

export function toEventDetailResponse({ participations, ...event }: EventDetailView): EventDetailResponseDto {
  const lead = participations.find((p) => p.role === 'LEAD' && p.status === 'ACTIVE' && p.acceptedLead);

  return {
    event: toEventResponse(event),
    lead:
      lead?.acceptedLead
        ? {
            organizationId: lead.organization.id,
            organizationName: lead.organization.name,
            accountId: lead.acceptedLead.id,
            displayName: lead.acceptedLead.displayName,
          }
        : null,
    participations: participations.map(({ acceptedLead: _lead, stockContributions, ...participation }) => ({
      ...toParticipationResponse(participation),
      contributions: stockContributions.map(({ contributedQuantity, remainingQuantity, createdAt, ...contribution }) => ({
        ...contribution,
        contributedQuantity: contributedQuantity.toString(),
        remainingQuantity: remainingQuantity.toString(),
        createdAt: createdAt.toISOString(),
      })),
    })),
  };
}
