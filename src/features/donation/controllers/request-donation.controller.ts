import { Body, Controller, Param, Post } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiServiceUnavailableResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { z } from 'zod';
import { CurrentSession } from '../../auth/decorators/current-session.decorator.js';
import { Roles } from '../../auth/decorators/roles.decorator.js';
import type { AuthenticatedSession } from '../../auth/session/session.types.js';
import { type CreateDonationDto, createDonationSchema } from '../dto/create-donation.dto.js';
import { type DonationResponseDto, donationResponseSchema } from '../dto/donation-response.dto.js';
import { DonationService } from '../donation.service.js';

// Donating to a funds item. The item comes from the path; the body is only the amount.
@Controller('requests/:requestId/items/:itemId/donations')
@ApiUnauthorizedResponse({ description: 'No valid session' })
export class RequestDonationController {
  constructor(private readonly donationService: DonationService) {}

  @Post()
  @Roles('MEMBER')
  @ApiCreatedResponse({ standardSchema: donationResponseSchema, description: 'CONFIRMED or FAILED, or PENDING if the receipt has not arrived yet' })
  @ApiBadRequestResponse({ description: 'Invalid amount, or not a funds item' })
  @ApiForbiddenResponse({ description: 'The system admin, or the requester donating to its own request' })
  @ApiNotFoundResponse({ description: 'Item not found in this request' })
  @ApiConflictResponse({ description: 'Event not active, item not open, more than the item still needs, or not enough TRNSK' })
  @ApiServiceUnavailableResponse({ description: 'The Sepolia network is unreachable, or the gas wallet is empty' })
  donate(
    @CurrentSession() auth: AuthenticatedSession,
    @Param('requestId', { schema: z.uuid() }) requestId: string,
    @Param('itemId', { schema: z.uuid() }) itemId: string,
    @Body({ schema: createDonationSchema }) dto: CreateDonationDto,
  ): Promise<DonationResponseDto> {
    return this.donationService.donate(auth, requestId, itemId, dto);
  }
}
