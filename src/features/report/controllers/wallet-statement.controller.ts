import { Controller, Get, Header } from '@nestjs/common';
import {
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { CurrentSession } from '../../auth/decorators/current-session.decorator.js';
import type { AuthenticatedSession } from '../../auth/session/session.types.js';
import {
  type WalletStatementDto,
  walletStatementSchema,
} from '../dto/report.dto.js';
import { ReportService } from '../report.service.js';

// R4 for the signed-in account's own wallet.
@Controller('wallets/me/statement')
@ApiUnauthorizedResponse({ description: 'No valid session' })
export class WalletStatementController {
  constructor(private readonly reportService: ReportService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: walletStatementSchema })
  @ApiNotFoundResponse({ description: 'The account has no wallet' })
  get(
    @CurrentSession() auth: AuthenticatedSession,
  ): Promise<WalletStatementDto> {
    return this.reportService.walletStatement({ accountId: auth.accountId });
  }
}
