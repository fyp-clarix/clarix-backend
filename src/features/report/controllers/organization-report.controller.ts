import { Controller, Get, Header } from '@nestjs/common';
import {
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiParam,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { CurrentMembership } from '../../organization/membership/decorators/current-membership.decorator.js';
import { OrgRoles } from '../../organization/membership/decorators/org-roles.decorator.js';
import type { ActiveMembership } from '../../organization/membership/membership.types.js';
import {
  type ContributionReportDto,
  contributionReportSchema,
  type InventoryReportDto,
  inventoryReportSchema,
  type WalletStatementDto,
  walletStatementSchema,
} from '../dto/report.dto.js';
import { ReportService } from '../report.service.js';

// R2, R3 and the organization's R4, inside its workspace.
@Controller('organizations/:orgId')
@ApiParam({
  name: 'orgId',
  type: String,
  format: 'uuid',
  description: 'The organization',
})
@ApiUnauthorizedResponse({ description: 'No valid session' })
@ApiForbiddenResponse({
  description:
    'Not an active member with the role, or organization not verified',
})
export class OrganizationReportController {
  constructor(private readonly reportService: ReportService) {}

  @Get('reports/contribution')
  @OrgRoles('ORG_ADMIN', 'LEAD_COORDINATOR')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: contributionReportSchema })
  contribution(
    @CurrentMembership() actor: ActiveMembership,
  ): Promise<ContributionReportDto> {
    return this.reportService.contribution(actor.organizationId);
  }

  @Get('reports/inventory')
  @OrgRoles()
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: inventoryReportSchema })
  inventory(
    @CurrentMembership() actor: ActiveMembership,
  ): Promise<InventoryReportDto> {
    return this.reportService.inventory(actor.organizationId);
  }

  // As the wallet itself (2026-11-26): its ORG_ADMINs and LEAD_COORDINATORs.
  @Get('wallet/statement')
  @OrgRoles('ORG_ADMIN', 'LEAD_COORDINATOR')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: walletStatementSchema })
  walletStatement(
    @CurrentMembership() actor: ActiveMembership,
  ): Promise<WalletStatementDto> {
    return this.reportService.walletStatement({
      organizationId: actor.organizationId,
    });
  }
}
