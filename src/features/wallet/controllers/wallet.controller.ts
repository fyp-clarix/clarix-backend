import { Controller, Get, Header } from '@nestjs/common';
import { ApiNotFoundResponse, ApiOkResponse, ApiServiceUnavailableResponse, ApiUnauthorizedResponse } from '@nestjs/swagger';
import { CurrentSession } from '../../auth/decorators/current-session.decorator.js';
import type { AuthenticatedSession } from '../../auth/session/session.types.js';
import { type WalletResponseDto, walletResponseSchema } from '../dto/wallet-response.dto.js';
import { WalletService } from '../wallet.service.js';

// The signed-in account's own custodied wallet.
@Controller('wallets')
@ApiUnauthorizedResponse({ description: 'No valid session' })
export class WalletController {
  constructor(private readonly walletService: WalletService) {}

  @Get('me')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: walletResponseSchema })
  @ApiNotFoundResponse({ description: 'The account has no wallet' })
  @ApiServiceUnavailableResponse({ description: 'The Sepolia network is unreachable' })
  getMine(@CurrentSession() auth: AuthenticatedSession): Promise<WalletResponseDto> {
    return this.walletService.getMine(auth.accountId);
  }
}
