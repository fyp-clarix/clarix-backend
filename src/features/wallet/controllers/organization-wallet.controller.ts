import { Controller, Get, Header } from '@nestjs/common';
import {
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiParam,
  ApiServiceUnavailableResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { CurrentMembership } from '../../organization/membership/decorators/current-membership.decorator.js';
import { OrgRoles } from '../../organization/membership/decorators/org-roles.decorator.js';
import type { ActiveMembership } from '../../organization/membership/membership.types.js';
import { type WalletResponseDto, walletResponseSchema } from '../dto/wallet-response.dto.js';
import { WalletService } from '../wallet.service.js';

// The organization's own wallet. Its ORG_ADMINs and LEAD_COORDINATORs see and move it (2026-11-26).
@Controller('organizations/:orgId/wallet')
// OrgRolesGuard reads :orgId, so no handler declares it; this puts it in the OpenAPI document.
@ApiParam({ name: 'orgId', type: String, format: 'uuid', description: 'The organization' })
@ApiUnauthorizedResponse({ description: 'No valid session' })
@ApiForbiddenResponse({ description: 'Not an active ORG_ADMIN or LEAD_COORDINATOR, or organization not verified' })
@ApiNotFoundResponse({ description: 'Organization not found, or it has no wallet yet' })
export class OrganizationWalletController {
  constructor(private readonly walletService: WalletService) {}

  @Get()
  @OrgRoles('ORG_ADMIN', 'LEAD_COORDINATOR')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: walletResponseSchema })
  @ApiServiceUnavailableResponse({ description: 'The Sepolia network is unreachable' })
  get(@CurrentMembership() actor: ActiveMembership): Promise<WalletResponseDto> {
    return this.walletService.getOrganization(actor.organizationId);
  }
}
