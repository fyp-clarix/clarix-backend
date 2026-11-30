import { Controller, Get, Header, Param } from '@nestjs/common';
import { ApiNotFoundResponse, ApiOkResponse, ApiUnauthorizedResponse } from '@nestjs/swagger';
import { z } from 'zod';
import { CurrentSession } from '../../../auth/decorators/current-session.decorator.js';
import type { AuthenticatedSession } from '../../../auth/session/session.types.js';
import { type ProviderOrderDto, providerOrderSchema } from '../../../wallet/dto/wallet-response.dto.js';
import { ProviderOrderService } from '../provider-order.service.js';

// One order, for a page waiting on it (a top-up isn't in the wallet list until it is confirmed).
@Controller('provider-orders')
@ApiUnauthorizedResponse({ description: 'No valid session' })
export class ProviderOrderController {
  constructor(private readonly providerOrderService: ProviderOrderService) {}

  @Get(':orderId')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: providerOrderSchema })
  @ApiNotFoundResponse({ description: 'No such order, or not one the caller started or whose organization wallet it is' })
  get(@CurrentSession() auth: AuthenticatedSession, @Param('orderId', { schema: z.uuid() }) orderId: string): Promise<ProviderOrderDto> {
    return this.providerOrderService.getForViewer(auth.accountId, orderId);
  }
}
