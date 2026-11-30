import { Body, Controller, Post } from '@nestjs/common';
import { ApiBadRequestResponse, ApiConflictResponse, ApiCreatedResponse, ApiForbiddenResponse, ApiUnauthorizedResponse } from '@nestjs/swagger';
import { CurrentSession } from '../../auth/decorators/current-session.decorator.js';
import { Roles } from '../../auth/decorators/roles.decorator.js';
import type { AuthenticatedSession } from '../../auth/session/session.types.js';
import { type CreateRequestDto, createRequestSchema } from '../dto/create-request.dto.js';
import { type RequestResponseDto, requestResponseSchema } from '../dto/request-response.dto.js';
import { RequestService } from '../request.service.js';

// An appeal: a funds-only request outside any event (2026-12-01). Managed afterwards through /requests/{id}.
@Controller('appeals')
@ApiUnauthorizedResponse({ description: 'No valid session' })
export class AppealController {
  constructor(private readonly requestService: RequestService) {}

  // A member for themselves, or (asOrganization) an org admin, lead coordinator or coordinator for the organization.
  @Post()
  @Roles('MEMBER')
  @ApiCreatedResponse({ standardSchema: requestResponseSchema })
  @ApiBadRequestResponse({ description: 'Invalid body, unknown location, a category that is not funds, or a unit the category does not allow' })
  @ApiForbiddenResponse({ description: 'The system admin; for an organization appeal, a role other than ORG_ADMIN, LEAD_COORDINATOR or COORDINATOR; or a bad Origin/CSRF token' })
  @ApiConflictResponse({ description: 'The organization or account has no wallet to receive funds' })
  createAppeal(@CurrentSession() auth: AuthenticatedSession, @Body({ schema: createRequestSchema }) dto: CreateRequestDto): Promise<RequestResponseDto> {
    return this.requestService.createRequest(auth, null, dto);
  }
}
