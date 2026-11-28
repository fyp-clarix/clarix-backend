import { Controller, Get } from '@nestjs/common';
import { ApiOkResponse } from '@nestjs/swagger';
import { Public } from '../../auth/decorators/public.decorator.js';
import { LookupService } from '../lookup.service.js';
import {
  listCategoriesResponseSchema,
  type ListCategoriesResponseDto,
} from '../dto/list-categories-response.dto.js';
import {
  listLocationsResponseSchema,
  type ListLocationsResponseDto,
} from '../dto/list-locations-response.dto.js';

// Public reference data for forms and maps: /categories and /locations.
@Controller()
export class LookupController {
  constructor(private readonly lookupService: LookupService) {}

  @Get('categories')
  @Public()
  @ApiOkResponse({ standardSchema: listCategoriesResponseSchema })
  listCategories(): Promise<ListCategoriesResponseDto> {
    return this.lookupService.listCategories();
  }

  @Get('locations')
  @Public()
  @ApiOkResponse({ standardSchema: listLocationsResponseSchema })
  listLocations(): Promise<ListLocationsResponseDto> {
    return this.lookupService.listLocations();
  }
}
