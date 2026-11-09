import { Body, Controller, Post } from "@nestjs/common";
import { OrganizationService } from "./organization.service.js";
import { ApiConflictResponse, ApiCreatedResponse, ApiUnauthorizedResponse } from "@nestjs/swagger";
import { type OrgApplicationResponseDto, orgApplicationResponseSchema } from "./dto/application-response.dto.js";
import { CurrentSession } from "../auth/decorators/current-session.decorator.js";
import type { AuthenticatedSession } from "../auth/session/session.types.js";
import { type OrgApplyDto, orgApplySchema } from "./dto/apply/apply-organization.dto.js";

@Controller('organizations')
export class OrganizationController {
  constructor(
    private readonly orgService: OrganizationService,
  ) {}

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
}
