import { Body, Controller, Get, Header, HttpCode, Param, Post, Query } from "@nestjs/common";
import {
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiUnauthorizedResponse,
} from "@nestjs/swagger";
import { z } from "zod";
import { CurrentSession } from "../../auth/decorators/current-session.decorator.js";
import { Roles } from "../../auth/decorators/roles.decorator.js";
import type { AuthenticatedSession } from "../../auth/session/session.types.js";
import { OrganizationService } from "../organization.service.js";
import { type OrgReviewDto, orgReviewSchema } from "../dto/review-organization.dto.js";
import {
  type OrgListApplicationsQueryDto,
  orgListApplicationsQuerySchema,
} from "../dto/list-applications/list-applications.dto.js";
import {
  type OrgListApplicationsResponseDto,
  orgListApplicationsResponseSchema,
} from "../dto/list-applications/list-applications-response.dto.js";

// Organization review; @Roles makes every route SYSTEM_ADMIN-only.
@Controller('admin/organizations')
@Roles('SYSTEM_ADMIN')
@ApiUnauthorizedResponse({ description: 'No valid session' })
@ApiForbiddenResponse({ description: 'Not a SYSTEM_ADMIN, or a bad Origin/CSRF token' })
export class AdminOrganizationController {
  constructor(
    private readonly organizationService: OrganizationService,
  ) {}

  // Without ?status, the review queue: PENDING applications, newest first.
  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: orgListApplicationsResponseSchema })
  listApplications(
    @Query({ schema: orgListApplicationsQuerySchema }) query: OrgListApplicationsQueryDto,
  ): Promise<OrgListApplicationsResponseDto> {
    return this.organizationService.listForReview(query);
  }

  @Post(':id/approve')
  @HttpCode(204)
  @ApiNoContentResponse({ description: 'Organization verified and the applicant made its ORG_ADMIN' })
  @ApiNotFoundResponse({ description: 'Application not found' })
  @ApiConflictResponse({ description: 'Not PENDING, or the applicant already belongs to another organization' })
  async approve(
    @CurrentSession() auth: AuthenticatedSession,
    @Param('id', { schema: z.uuid() }) id: string,
    @Body({ schema: orgReviewSchema }) dto: OrgReviewDto,
  ): Promise<void> {
    await this.organizationService.approve(auth.accountId, id, dto.reason);
  }

  @Post(':id/reject')
  @HttpCode(204)
  @ApiNoContentResponse({ description: 'Application rejected; the applicant may apply again' })
  @ApiNotFoundResponse({ description: 'Application not found' })
  @ApiConflictResponse({ description: 'Not PENDING' })
  async reject(
    @CurrentSession() auth: AuthenticatedSession,
    @Param('id', { schema: z.uuid() }) id: string,
    @Body({ schema: orgReviewSchema }) dto: OrgReviewDto,
  ): Promise<void> {
    await this.organizationService.reject(auth.accountId, id, dto.reason);
  }
}
