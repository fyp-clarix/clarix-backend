import type { RequestPlaceInputDto } from '../request/dto/request-place.dto.js';
import { ConflictException, Injectable } from '@nestjs/common';
import type { OrgSiteInputDto } from '../organization/dto/apply/apply-organization.dto.js';
import { LookupRepository, type LocationView } from './lookup.repository.js';
import type { ListCategoriesResponseDto } from './dto/list-categories-response.dto.js';
import type { ListLocationsResponseDto } from './dto/list-locations-response.dto.js';

export const MAX_SITES = 10;

@Injectable()
export class LookupService {
  constructor(private readonly repository: LookupRepository) {}

  async listCategories(): Promise<ListCategoriesResponseDto> {
    return { items: await this.repository.findActiveCategories() };
  }

  // The shared public places. Prisma returns Decimal(9,6) coordinates; the API sends plain numbers.
  async listLocations(): Promise<ListLocationsResponseDto> {
    return { items: (await this.repository.findLocations()).map(toLocation) };
  }

  /** An organization's own sites (2026-12-14), in the same shape as the shared places. */
  async listSites(organizationId: string): Promise<ListLocationsResponseDto> {
    return { items: (await this.repository.findSites(organizationId)).map(toLocation) };
  }

  /** Adds a site to a verified organization, up to the same ten an application may declare. */
  async addSite(organizationId: string, dto: OrgSiteInputDto): Promise<ListLocationsResponseDto['items'][number]> {
    if ((await this.repository.countSites(organizationId)) >= MAX_SITES) {
      throw new ConflictException(`An organization can have at most ${MAX_SITES} sites`);
    }
    return toLocation(await this.repository.createSite(organizationId, dto));
  }

  // A request's place: a shared public place, never an organization's site or another request's picked point.
  async isSharedLocation(id: string): Promise<boolean> {
    const location = await this.repository.findLocationById(id);
    return location !== null && location.organizationId === null && !location.pickedForRequest;
  }

  /** Saves a point picked on the map for one request; returns its location id. */
  async createRequestPlace(place: RequestPlaceInputDto): Promise<string> {
    return (await this.repository.createRequestPlace(place)).id;
  }

  /**
   * Where an organization may hold stock: one of its own sites; or, while it has declared none, any shared public
   * place (organizations from before sites existed, and those that skipped them when applying).
   */
  async isStockLocation(organizationId: string, id: string): Promise<boolean> {
    const location = await this.repository.findLocationById(id);
    if (!location || location.pickedForRequest) return false;
    if (location.organizationId !== null) return location.organizationId === organizationId;
    return (await this.repository.countSites(organizationId)) === 0;
  }

  // For validating inventory rows (and later request items). Includes inactive categories.
  findCategoryById(id: string) {
    return this.repository.findCategoryById(id);
  }

}

function toLocation(location: LocationView): ListLocationsResponseDto['items'][number] {
  return { ...location, latitude: location.latitude.toNumber(), longitude: location.longitude.toNumber() };
}
