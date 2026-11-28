import { Controller, Get, Param, Query } from '@nestjs/common';
import { ApiNotFoundResponse, ApiOkResponse } from '@nestjs/swagger';
import { z } from 'zod';
import { Public } from '../../../auth/decorators/public.decorator.js';
import {
  type FeaturedEventsResponseDto,
  featuredEventsResponseSchema,
  type ListPublicPlacesResponseDto,
  listPublicPlacesResponseSchema,
  type ListPublicEventsQueryDto,
  listPublicEventsQuerySchema,
  type ListPublicEventsResponseDto,
  listPublicEventsResponseSchema,
  type PublicEventDetailDto,
  publicEventDetailSchema,
} from '../../dto/public-event.dto.js';
import { PublicEventService } from '../public-event.service.js';

// Signed out: events that have their lead, their organizations and their requests' needs and progress.
@Controller('public/events')
@Public()
export class PublicEventController {
  constructor(private readonly publicEventService: PublicEventService) {}

  @Get()
  @ApiOkResponse({ standardSchema: listPublicEventsResponseSchema })
  listEvents(@Query({ schema: listPublicEventsQuerySchema }) query: ListPublicEventsQueryDto): Promise<ListPublicEventsResponseDto> {
    return this.publicEventService.listEvents(query);
  }

  // Declared before :eventId so these paths are not read as an event id.
  @Get('featured')
  @ApiOkResponse({ standardSchema: featuredEventsResponseSchema })
  featuredEvents(): Promise<FeaturedEventsResponseDto> {
    return this.publicEventService.featuredEvents();
  }

  @Get('places')
  @ApiOkResponse({ standardSchema: listPublicPlacesResponseSchema })
  places(): Promise<ListPublicPlacesResponseDto> {
    return this.publicEventService.places();
  }

  @Get(':eventId')
  @ApiOkResponse({ standardSchema: publicEventDetailSchema })
  @ApiNotFoundResponse({ description: 'No such event, or it is still awaiting its lead' })
  getEvent(@Param('eventId', { schema: z.uuid() }) eventId: string): Promise<PublicEventDetailDto> {
    return this.publicEventService.getEvent(eventId);
  }
}
