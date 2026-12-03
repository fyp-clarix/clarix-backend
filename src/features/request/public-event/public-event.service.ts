import { Injectable, NotFoundException } from '@nestjs/common';
import { RequestItemStatus } from '../../../generated/prisma/enums.js';
import {
  type FeaturedEventsResponseDto,
  type ListPublicEventsQueryDto,
  type ListPublicEventsResponseDto,
  type ListPublicPlacesResponseDto,
  PUBLIC_EVENT_STATUSES,
  type PublicEventDetailDto,
  type PublicEventSummaryDto,
} from '../dto/public-event.dto.js';
import { toRequestResponse } from '../request.mappers.js';
import { type ItemProgress, type NeedsView, type PublicEventSummaryView, RequestRepository } from '../request.repository.js';
import { StorageService } from '../../storage/storage.service.js';
import { eventOf } from '../request-event.js';

// The signed-out transparency view (FR-07): events that have their lead, the organizations taking part,
// and every request's needs and progress. Publication is not verification of the needs.
@Injectable()
export class PublicEventService {
  constructor(
    private readonly repository: RequestRepository,
    private readonly storage: StorageService,
  ) {}

  async listEvents(query: ListPublicEventsQueryDto): Promise<ListPublicEventsResponseDto> {
    const filter = { status: query.status, categories: query.categories, q: query.q || undefined };
    const [{ items, total }, counts] = await Promise.all([
      this.repository.findManyPublicEvents(filter, query),
      this.repository.countPublicEventsByStatus(filter),
    ]);
    return {
      items: await this.summarise(items),
      total,
      limit: query.limit,
      offset: query.offset,
      statusCounts: Object.fromEntries(PUBLIC_EVENT_STATUSES.map((status) => [status, counts.get(status) ?? 0])) as ListPublicEventsResponseDto['statusCounts'],
    };
  }

  // The home page hero: up to MAX_HERO featured events, or the newest active ones when none are featured.
  async featuredEvents(): Promise<FeaturedEventsResponseDto> {
    const featured = await this.repository.findFeaturedPublicEvents(MAX_HERO);
    if (featured.length > 0) return { source: 'FEATURED', items: await this.summarise(featured) };
    return { source: 'NEWEST', items: await this.summarise(await this.repository.findNewestActiveEvents(MAX_HERO)) };
  }

  // The home map: one row per place and active event, with how many requests there are still open.
  async places(): Promise<ListPublicPlacesResponseDto> {
    const requests = await this.repository.findActiveEventRequests();
    const progress = await this.repository.findProgress(requests.flatMap((request) => request.items.map((item) => item.id)));
    const rows = new Map<string, { request: (typeof requests)[number]; requestCount: number; openRequestCount: number; needed: Map<string, number> }>();

    for (const request of requests) {
      const key = `${eventOf(request.event).id}:${request.location.id}`;
      const row = rows.get(key) ?? { request, requestCount: 0, openRequestCount: 0, needed: new Map<string, number>() };
      row.requestCount++;
      if (request.status === 'OPEN') row.openRequestCount++;
      for (const code of stillNeeded(request, progress)) row.needed.set(code, (row.needed.get(code) ?? 0) + 1);
      rows.set(key, row);
    }

    return {
      items: [...rows.values()].map(({ request: { event, location }, requestCount, openRequestCount, needed }) => ({
        location: { id: location.id, name: location.name, area: location.area, latitude: location.latitude.toNumber(), longitude: location.longitude.toNumber() },
        event: eventOf(event),
        requestCount,
        openRequestCount,
        needsHelp: needed.size > 0,
        neededCategories: byCount(needed),
      })),
    };
  }

  // Adds each event's places, towns, what it still needs and its item counts, from one query for the whole page.
  private async summarise(events: PublicEventSummaryView[]): Promise<PublicEventSummaryDto[]> {
    const requests = await this.repository.findEventNeeds(events.map((event) => event.id));
    const progress = await this.repository.findProgress(requests.flatMap((request) => request.items.map((item) => item.id)));
    const byEvent = new Map<string, NeedsView[]>();
    for (const request of requests) {
      const eventId = eventOf(request.eventId);
      byEvent.set(eventId, [...(byEvent.get(eventId) ?? []), request]);
    }

    return events.map(({ participations, _count, createdAt, coverKey, featuredAt, ...event }) => {
      const own = byEvent.get(event.id) ?? [];
      const areas = new Map<string, number>();
      const needed = new Map<string, number>();
      const itemCounts = { met: 0, underway: 0, open: 0 };

      for (const request of own) {
        if (request.location.area) areas.set(request.location.area, (areas.get(request.location.area) ?? 0) + 1);
        for (const code of stillNeeded(request, progress)) needed.set(code, (needed.get(code) ?? 0) + 1);
        for (const item of request.items) {
          if (item.status === RequestItemStatus.TARGET_MET) itemCounts.met++;
          else if (item.status === RequestItemStatus.OPEN) {
            if (progress.get(item.id)?.hasContribution) itemCounts.underway++;
            else itemCounts.open++;
          }
        }
      }

      return {
        ...event,
        coverUrl: this.storage.mediaUrl(coverKey),
        createdAt: createdAt.toISOString(),
        leadOrganization: this.organization(participations[0]?.organization ?? null),
        requestCount: _count.requests,
        featured: featuredAt !== null,
        areas: byCount(areas),
        placeCount: new Set(own.map((request) => request.location.id)).size,
        neededCategories: byCount(needed),
        itemCounts,
      };
    });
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

/** The most events the home page hero shows; matches the admin's featuring limit. */
const MAX_HERO = 5;

// Category codes of a request's open items that are still short of their target once commitments count.
function stillNeeded(request: Pick<NeedsView, 'items'>, progress: Map<string, ItemProgress>): string[] {
  return request.items
    .filter((item) => {
      if (item.status !== RequestItemStatus.OPEN) return false;
      const p = progress.get(item.id);
      return !p || p.completed.plus(p.committed).plus(p.pending).lessThan(item.targetQuantity);
    })
    .map((item) => item.category.code);
}

// Keys ordered by their count, most first; ties keep first-seen order.
function byCount(counts: Map<string, number>): string[] {
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([key]) => key);
}
