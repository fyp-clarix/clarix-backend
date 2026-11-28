import { Body, Controller, Ip, Post } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiServiceUnavailableResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { CurrentSession } from '../../../auth/decorators/current-session.decorator.js';
import { Roles } from '../../../auth/decorators/roles.decorator.js';
import type { AuthenticatedSession } from '../../../auth/session/session.types.js';
import { type RampSessionResponseDto, rampSessionResponseSchema } from '../dto/ramp-session-response.dto.js';
import { type StartOffRampDto, startOffRampSchema, type StartOnRampDto, startOnRampSchema } from '../dto/start-ramp.dto.js';
import { ProviderOrderService } from '../provider-order.service.js';

// Buying and selling TRNSK for the signed-in account's own wallet through Transak staging. Members only:
// the system admin has no wallet to fund.
@Controller('wallets/me')
@Roles('MEMBER')
@ApiUnauthorizedResponse({ description: 'No valid session' })
@ApiForbiddenResponse({ description: 'The system admin, or a bad Origin/CSRF token' })
@ApiServiceUnavailableResponse({ description: 'Transak or the Sepolia network is unreachable' })
export class WalletRampController {
  constructor(private readonly providerOrderService: ProviderOrderService) {}

  @Post('on-ramp')
  @ApiCreatedResponse({ standardSchema: rampSessionResponseSchema, description: 'A PENDING order and the widget link to open now' })
  @ApiBadRequestResponse({ description: 'Invalid amount' })
  @ApiConflictResponse({ description: 'The account has no wallet' })
  startOnRamp(
    @CurrentSession() auth: AuthenticatedSession,
    @Body({ schema: startOnRampSchema }) dto: StartOnRampDto,
    @Ip() ip: string,
  ): Promise<RampSessionResponseDto> {
    return this.providerOrderService.startOnRamp(auth, dto, ip);
  }

  @Post('off-ramp')
  @ApiCreatedResponse({ standardSchema: rampSessionResponseSchema, description: 'A PENDING order and the widget link to open now' })
  @ApiBadRequestResponse({ description: 'Invalid amount' })
  @ApiConflictResponse({ description: 'The account has no wallet, or not enough TRNSK in it' })
  startOffRamp(
    @CurrentSession() auth: AuthenticatedSession,
    @Body({ schema: startOffRampSchema }) dto: StartOffRampDto,
    @Ip() ip: string,
  ): Promise<RampSessionResponseDto> {
    return this.providerOrderService.startOffRamp(auth, { accountId: auth.accountId }, dto, ip);
  }
}
