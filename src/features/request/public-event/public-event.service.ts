import { Injectable, NotFoundException } from '@nestjs/common';
import type {
  ListPublicEventsQueryDto,
  ListPublicEventsResponseDto,
  PublicEventDetailDto,
} from '../dto/public-event.dto.js';
import { toRequestResponse } from '../request.mappers.js';
import { RequestRepository } from '../request.repository.js';
import { StorageService } from '../../storage/storage.service.js';

// The signed-out transparency view (FR-07): events that have their lead, the organizations taking part,
// and every request's needs and progress. Publication is not verification of the needs.
@Injectable()
export class PublicEventService {
  constructor(
    private readonly repository: RequestRepository,
    private readonly storage: StorageService,
  ) {}

  async listEvents(query: ListPublicEventsQueryDto): Promise<ListPublicEventsResponseDto> {
    const { items, total } = await this.repository.findManyPublicEvents(query);
    return {
      items: items.map(({ participations, _count, createdAt, coverKey, ...event }) => ({
        ...event,
        coverUrl: this.storage.mediaUrl(coverKey),
        createdAt: createdAt.toISOString(),
        leadOrganization: this.organization(participations[0]?.organization ?? null),
        requestCount: _count.requests,
      })),
      total,
      limit: query.limit,
      offset: query.offset,
    };
  }

  // An event still awaiting its lead is not public yet, so it is a 404 like a missing one.
  async getEvent(eventId: string): Promise<PublicEventDetailDto> {
    const event = await this.repository.findPublicEvent(eventId);
    if (!event) throw new NotFoundException('Event not found');

    const progress = await this.repository.findProgress(event.requests.flatMap((request) => request.items.map((item) => item.id)));
    const lead = event.participations.find((p) => p.role === 'LEAD');

    return {
      event: {
        id: event.id,
        title: event.title,
        description: event.description,
        status: event.status,
        coverUrl: this.storage.mediaUrl(event.coverKey),
        createdAt: event.createdAt.toISOString(),
        leadOrganization: lead ? this.organization(lead.organization) : null,
      },
      organizations: event.participations.map(({ role, organization: { logoKey, ...org } }) => ({ ...org, logoUrl: this.storage.mediaUrl(logoKey), role })),
      requests: event.requests.map((request) => toRequestResponse.publicRequest(request, progress, this.storage.media)),
    };
  }

  private organization(org: { id: string; name: string; logoKey: string | null } | null) {
    return org ? { id: org.id, name: org.name, logoUrl: this.storage.mediaUrl(org.logoKey) } : null;
  }
}
