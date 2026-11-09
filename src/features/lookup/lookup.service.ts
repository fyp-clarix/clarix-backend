import { Injectable } from '@nestjs/common';
import { LookupRepository } from './lookup.repository.js';
import type { ListCategoriesResponseDto } from './dto/list-categories-response.dto.js';
import type { ListLocationsResponseDto } from './dto/list-locations-response.dto.js';

@Injectable()
export class LookupService {
  constructor(private readonly repository: LookupRepository) {}

  async listCategories(): Promise<ListCategoriesResponseDto> {
    return { items: await this.repository.findActiveCategories() };
  }

  // Prisma returns Decimal(9,6) coordinates; the API sends plain numbers.
  async listLocations(): Promise<ListLocationsResponseDto> {
    const locations = await this.repository.findLocations();

    return {
      items: locations.map((location) => ({
        ...location,
        latitude: location.latitude.toNumber(),
        longitude: location.longitude.toNumber(),
      })),
    };
  }

  // For validating inventory rows (and later request items). Includes inactive categories.
  findCategoryById(id: string) {
    return this.repository.findCategoryById(id);
  }

  findLocationById(id: string) {
    return this.repository.findLocationById(id);
  }
}
