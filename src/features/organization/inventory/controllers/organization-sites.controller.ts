import { Body, Controller, Get, Header, Post } from '@nestjs/common';
import { ApiBadRequestResponse, ApiConflictResponse, ApiCreatedResponse, ApiForbiddenResponse, ApiNotFoundResponse, ApiOkResponse, ApiParam, ApiUnauthorizedResponse } from '@nestjs/swagger';
import { OrgRoles } from '../../membership/decorators/org-roles.decorator.js';
import { CurrentMembership } from '../../membership/decorators/current-membership.decorator.js';
import type { ActiveMembership } from '../../membership/membership.types.js';
import { LookupService } from '../../../lookup/lookup.service.js';
import { listLocationsResponseSchema, locationSchema, type ListLocationsResponseDto } from '../../../lookup/dto/list-locations-response.dto.js';
import { orgSiteInputSchema, type OrgSiteInputDto } from '../../dto/apply/apply-organization.dto.js';

// The organization's own sites (2026-12-14): declared when it applied, or added later by its stock editors. Where its
// stock is held; while it has none, its stock uses the shared public places (GET /locations).
@Controller('organizations/:orgId/sites')
@ApiParam({ name: 'orgId', type: String, format: 'uuid', description: 'The organization' })
@ApiUnauthorizedResponse({ description: 'No valid session' })
@ApiForbiddenResponse({ description: 'Not an active member, or organization not verified' })
@ApiNotFoundResponse({ description: 'Organization not found' })
export class OrganizationSitesController {
  constructor(private readonly lookupService: LookupService) {}

  // Any active member, STAFF included, as for the inventory itself.
  @Get()
  @OrgRoles()
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: listLocationsResponseSchema })
  listSites(@CurrentMembership() actor: ActiveMembership): Promise<ListLocationsResponseDto> {
    return this.lookupService.listSites(actor.organizationId);
  }

  // The stock editors add a site, for example when the organization declared none when applying.
  @Post()
  @OrgRoles('COORDINATOR', 'LEAD_COORDINATOR', 'ORG_ADMIN')
  @ApiCreatedResponse({ standardSchema: locationSchema })
  @ApiBadRequestResponse({ description: 'Invalid body, or a point outside Malaysia' })
  @ApiConflictResponse({ description: 'The organization already has ten sites' })
  addSite(
    @CurrentMembership() actor: ActiveMembership,
    @Body({ schema: orgSiteInputSchema }) dto: OrgSiteInputDto,
  ): Promise<ListLocationsResponseDto['items'][number]> {
    return this.lookupService.addSite(actor.organizationId, dto);
  }
}
