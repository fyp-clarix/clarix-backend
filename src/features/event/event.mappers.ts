import type { MediaUrl } from '../storage/storage.service.js';
import type { EventDetailResponseDto } from './dto/event-detail-response.dto.js';
import type { EventResponseDto } from './dto/event-response.dto.js';
import type { ParticipationResponseDto } from './dto/participation-response.dto.js';
import type { EventDetailView, EventView, ParticipationView } from './event.repository.js';

// Prisma returns Dates, Decimals and media keys; the API sends ISO strings, exact decimal strings and URLs.

export function toEventResponse({ createdAt, coverKey, featuredAt, ...event }: EventView, media: MediaUrl): EventResponseDto {
  return { ...event, coverUrl: media(coverKey), featuredAt: featuredAt?.toISOString() ?? null, createdAt: createdAt.toISOString() };
}

export function toParticipationResponse({ invitedAt, acceptedAt, organization, ...participation }: ParticipationView, media: MediaUrl): ParticipationResponseDto {
  const { logoKey, ...org } = organization;
  return {
    ...participation,
    organization: { ...org, logoUrl: media(logoKey) },
    invitedAt: invitedAt.toISOString(),
    acceptedAt: acceptedAt?.toISOString() ?? null,
  };
}

// Prisma returns Decimal coordinates; the API sends plain numbers.
const point = (at: { latitude: { toNumber(): number }; longitude: { toNumber(): number } }) => ({
  latitude: at.latitude.toNumber(),
  longitude: at.longitude.toNumber(),
});

export function toEventDetailResponse({ participations, ...event }: EventDetailView, media: MediaUrl): EventDetailResponseDto {
  const lead = participations.find((p) => p.role === 'LEAD' && p.status === 'ACTIVE' && p.acceptedLead);

  return {
    event: toEventResponse(event, media),
    lead:
      lead?.acceptedLead
        ? {
            organizationId: lead.organization.id,
            organizationName: lead.organization.name,
            accountId: lead.acceptedLead.id,
            displayName: lead.acceptedLead.displayName,
            avatarUrl: media(lead.acceptedLead.avatarKey),
          }
        : null,
    participations: participations.map(({ acceptedLead: _lead, stockContributions, organization: { sites, ...organization }, ...participation }) => ({
      ...toParticipationResponse({ ...participation, organization }, media),
      site: sites[0] ? { name: sites[0].name, ...point(sites[0]) } : null,
      contributions: stockContributions.map(({ contributedQuantity, remainingQuantity, createdAt, inventory: { imageKey, location, ...inventory }, ...contribution }) => ({
        ...contribution,
        inventory: { ...inventory, location: { id: location.id, name: location.name, ...point(location) }, imageUrl: media(imageKey) },
        contributedQuantity: contributedQuantity.toString(),
        remainingQuantity: remainingQuantity.toString(),
        createdAt: createdAt.toISOString(),
      })),
    })),
  };
}
