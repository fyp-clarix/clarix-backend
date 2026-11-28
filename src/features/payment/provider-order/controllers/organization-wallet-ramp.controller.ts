import { Body, Controller, Ip, Post } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiParam,
  ApiServiceUnavailableResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { CurrentSession } from '../../../auth/decorators/current-session.decorator.js';
import type { AuthenticatedSession } from '../../../auth/session/session.types.js';
import { CurrentMembership } from '../../../organization/membership/decorators/current-membership.decorator.js';
import { OrgRoles } from '../../../organization/membership/decorators/org-roles.decorator.js';
import type { ActiveMembership } from '../../../organization/membership/membership.types.js';
import { type RampSessionResponseDto, rampSessionResponseSchema } from '../dto/ramp-session-response.dto.js';
import { type StartOffRampDto, startOffRampSchema } from '../dto/start-ramp.dto.js';
import { ProviderOrderService } from '../provider-order.service.js';

// Selling the organization wallet's TRNSK for fiat paid to the organization's bank account, given to
// Transak in its widget. Any active ORG_ADMIN or LEAD_COORDINATOR may (2026-11-26).
@Controller('organizations/:orgId/wallet')
// OrgRolesGuard reads :orgId, so no handler declares it; this puts it in the OpenAPI document.
@ApiParam({ name: 'orgId', type: String, format: 'uuid', description: 'The organization' })
@ApiUnauthorizedResponse({ description: 'No valid session' })
@ApiForbiddenResponse({ description: 'Not an active ORG_ADMIN or LEAD_COORDINATOR, organization not verified, or a bad Origin/CSRF token' })
export class OrganizationWalletRampController {
  constructor(private readonly providerOrderService: ProviderOrderService) {}

  @Post('off-ramp')
  @OrgRoles('ORG_ADMIN', 'LEAD_COORDINATOR')
  @ApiCreatedResponse({ standardSchema: rampSessionResponseSchema, description: 'A PENDING order and the widget link to open now' })
  @ApiBadRequestResponse({ description: 'Invalid amount' })
  @ApiConflictResponse({ description: 'The organization has no wallet, or not enough TRNSK in it' })
  @ApiServiceUnavailableResponse({ description: 'Transak or the Sepolia network is unreachable' })
  startOffRamp(
    @CurrentSession() auth: AuthenticatedSession,
    @CurrentMembership() actor: ActiveMembership,
    @Body({ schema: startOffRampSchema }) dto: StartOffRampDto,
    @Ip() ip: string,
  ): Promise<RampSessionResponseDto> {
    return this.providerOrderService.startOffRamp(auth, { organizationId: actor.organizationId }, dto, ip);
  }
}
