import { Controller, Param, Post } from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiServiceUnavailableResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { z } from 'zod';
import { CurrentSession } from '../../../auth/decorators/current-session.decorator.js';
import type { AuthenticatedSession } from '../../../auth/session/session.types.js';
import { type ProviderOrderDto, providerOrderSchema } from '../../../wallet/dto/wallet-response.dto.js';
import { ProviderOrderService } from '../provider-order.service.js';

// Acting on an existing on-ramp or off-ramp order. Who may act is checked against the order's wallet.
@Controller('provider-orders')
@ApiUnauthorizedResponse({ description: 'No valid session' })
export class ProviderOrderController {
  constructor(private readonly providerOrderService: ProviderOrderService) {}

  // Sends the off-ramp's TRNSK to Transak's deposit address, once; the user clicks it, the platform never does.
  @Post(':orderId/deposit')
  @ApiCreatedResponse({ standardSchema: providerOrderSchema, description: 'The order with depositTxHash set' })
  @ApiForbiddenResponse({ description: 'A bad Origin/CSRF token' })
  @ApiNotFoundResponse({ description: 'Order not found, or not one the caller may act on' })
  @ApiConflictResponse({ description: 'Not an off-ramp, no deposit address yet, no longer pending, already sent, or not enough TRNSK' })
  @ApiServiceUnavailableResponse({ description: 'The Sepolia network is unreachable, or the gas wallet is empty' })
  sendDeposit(
    @CurrentSession() auth: AuthenticatedSession,
    @Param('orderId', { schema: z.uuid() }) orderId: string,
  ): Promise<ProviderOrderDto> {
    return this.providerOrderService.sendDeposit(auth, orderId);
  }
}
