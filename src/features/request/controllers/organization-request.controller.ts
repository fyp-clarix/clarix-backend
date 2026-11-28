import { Controller, Get, Header, Query } from '@nestjs/common';
import { ApiForbiddenResponse, ApiNotFoundResponse, ApiOkResponse, ApiParam, ApiUnauthorizedResponse } from '@nestjs/swagger';
import { CurrentMembership } from '../../organization/membership/decorators/current-membership.decorator.js';
import { OrgRoles } from '../../organization/membership/decorators/org-roles.decorator.js';
import type { ActiveMembership } from '../../organization/membership/membership.types.js';
import { type ListRequestsQueryDto, listRequestsQuerySchema } from '../dto/list-requests.dto.js';
import { type ListRequestsResponseDto, listRequestsResponseSchema } from '../dto/request-response.dto.js';
import { RequestService } from '../request.service.js';

// The organization's own requests, for any of its members.
@Controller('organizations/:orgId/requests')
// OrgRolesGuard reads :orgId, so no handler declares it; this puts it in the OpenAPI document.
@ApiParam({ name: 'orgId', type: String, format: 'uuid', description: 'The organization' })
@ApiUnauthorizedResponse({ description: 'No valid session' })
@ApiForbiddenResponse({ description: 'Not an active member, or the organization is not verified' })
@ApiNotFoundResponse({ description: 'Organization not found' })
export class OrganizationRequestController {
  constructor(private readonly requestService: RequestService) {}

  @Get()
  @OrgRoles()
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: listRequestsResponseSchema })
  listRequests(@CurrentMembership() actor: ActiveMembership, @Query({ schema: listRequestsQuerySchema }) query: ListRequestsQueryDto): Promise<ListRequestsResponseDto> {
    return this.requestService.listForOrganization(actor.organizationId, query);
  }
}
