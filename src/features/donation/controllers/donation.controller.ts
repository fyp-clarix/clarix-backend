import { Controller, Get, Header, Param, Query } from '@nestjs/common';
import { ApiNotFoundResponse, ApiOkResponse, ApiUnauthorizedResponse } from '@nestjs/swagger';
import { z } from 'zod';
import { CurrentSession } from '../../auth/decorators/current-session.decorator.js';
import type { AuthenticatedSession } from '../../auth/session/session.types.js';
import {
  type DonationResponseDto,
  donationResponseSchema,
  type ListMyDonationsQueryDto,
  listMyDonationsQuerySchema,
  type ListMyDonationsResponseDto,
  listMyDonationsResponseSchema,
} from '../dto/donation-response.dto.js';
import { DonationService } from '../donation.service.js';

// The signed-in donor's own donations. Declare mine before :donationId, or Nest reads it as an id.
@Controller('donations')
@ApiUnauthorizedResponse({ description: 'No valid session' })
export class DonationController {
  constructor(private readonly donationService: DonationService) {}

  @Get('mine')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: listMyDonationsResponseSchema })
  listMine(
    @CurrentSession() auth: AuthenticatedSession,
    @Query({ schema: listMyDonationsQuerySchema }) query: ListMyDonationsQueryDto,
  ): Promise<ListMyDonationsResponseDto> {
    return this.donationService.listMine(auth, query);
  }

  @Get(':donationId')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: donationResponseSchema })
  @ApiNotFoundResponse({ description: 'Not found, or not your donation' })
  getMine(
    @CurrentSession() auth: AuthenticatedSession,
    @Param('donationId', { schema: z.uuid() }) donationId: string,
  ): Promise<DonationResponseDto> {
    return this.donationService.getMine(auth, donationId);
  }
}
