import { Body, Controller, Get, Header, Post, Query } from "@nestjs/common";
import { OrganizationService } from "../organization.service.js";
import {
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiUnauthorizedResponse,
} from "@nestjs/swagger";
import { type OrgApplicationResponseDto, orgApplicationResponseSchema } from "../dto/application-response.dto.js";
import { CurrentSession } from "../../auth/decorators/current-session.decorator.js";
import { Public } from "../../auth/decorators/public.decorator.js";
import type { AuthenticatedSession } from "../../auth/session/session.types.js";
import { type OrgApplyDto, orgApplySchema } from "../dto/apply/apply-organization.dto.js";
import { type OrgListPublicQueryDto, orgListPublicQuerySchema } from "../dto/list-public/list-organizations.dto.js";
import {
  type OrgListPublicResponseDto,
  orgListPublicResponseSchema,
} from "../dto/list-public/list-organizations-response.dto.js";

// Declare fixed paths (applications/mine) before any later :orgId route, or Nest reads them as an id.
@Controller('organizations')
export class OrganizationController {
  constructor(
    private readonly orgService: OrganizationService,
  ) {}

  @Get()
  @Public()
  @ApiOkResponse({ standardSchema: orgListPublicResponseSchema })
  listVerified(
    @Query({ schema: orgListPublicQuerySchema }) query: OrgListPublicQueryDto,
  ): Promise<OrgListPublicResponseDto> {
    return this.orgService.listVerified(query);
  }

  @Post()
  @ApiCreatedResponse({ standardSchema: orgApplicationResponseSchema })
  @ApiUnauthorizedResponse({ description: 'No valid session' })
  @ApiConflictResponse({ description: 'Already an active member, or already has a PENDING application' })
  async apply(
    @CurrentSession() auth: AuthenticatedSession,
    @Body({ schema: orgApplySchema }) dto: OrgApplyDto,
  ): Promise<OrgApplicationResponseDto> {
    return this.orgService.apply(auth.accountId, dto);
  }

  @Get('applications/mine')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: orgApplicationResponseSchema })
  @ApiUnauthorizedResponse({ description: 'No valid session' })
  @ApiNotFoundResponse({ description: 'The account has never applied' })
  getMyApplication(@CurrentSession() auth: AuthenticatedSession): Promise<OrgApplicationResponseDto> {
    return this.orgService.getMyApplication(auth.accountId);
  }
}
