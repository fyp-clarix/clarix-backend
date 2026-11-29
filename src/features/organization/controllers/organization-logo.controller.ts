import { Controller, Delete, HttpCode, Put, UploadedFile } from '@nestjs/common';
import { ApiForbiddenResponse, ApiNoContentResponse, ApiNotFoundResponse, ApiOkResponse, ApiParam, ApiUnauthorizedResponse } from '@nestjs/swagger';
import { DomainEventService } from '../../domain-event/domain-event.service.js';
import { type ImageUrlResponseDto, imageUrlResponseSchema } from '../../storage/dto/image-url-response.dto.js';
import { ImageUpload, type UploadedImage, uploadedBytes } from '../../storage/decorators/image-upload.decorator.js';
import { MediaService } from '../../storage/media/media.service.js';
import { CurrentMembership } from '../membership/decorators/current-membership.decorator.js';
import { OrgRoles } from '../membership/decorators/org-roles.decorator.js';
import type { ActiveMembership } from '../membership/membership.types.js';

// The organization's logo: public, shown wherever the organization is named. ORG_ADMIN only.
@Controller('organizations/:orgId/logo')
// OrgRolesGuard reads :orgId, so no handler declares it; this puts it in the OpenAPI document.
@ApiParam({ name: 'orgId', type: String, format: 'uuid', description: 'The organization' })
@ApiUnauthorizedResponse({ description: 'No valid session' })
@ApiForbiddenResponse({ description: 'Not an active ORG_ADMIN, organization not verified, or a bad Origin/CSRF token' })
@ApiNotFoundResponse({ description: 'Organization not found' })
export class OrganizationLogoController {
  constructor(
    private readonly mediaService: MediaService,
    private readonly domainEvents: DomainEventService,
  ) {}

  @Put()
  @OrgRoles('ORG_ADMIN')
  @ImageUpload()
  @ApiOkResponse({ standardSchema: imageUrlResponseSchema })
  uploadLogo(@CurrentMembership() actor: ActiveMembership, @UploadedFile() file: UploadedImage): Promise<ImageUrlResponseDto> {
    return this.mediaService.replace('logo', actor.organizationId, uploadedBytes(file), 'Organization not found', (sha256) => this.log(actor, sha256));
  }

  @Delete()
  @OrgRoles('ORG_ADMIN')
  @HttpCode(204)
  @ApiNoContentResponse({ description: 'Logo removed; the placeholder shows' })
  async removeLogo(@CurrentMembership() actor: ActiveMembership): Promise<void> {
    await this.mediaService.remove('logo', actor.organizationId, 'Organization not found', (sha256) => this.log(actor, sha256));
  }

  private async log(actor: ActiveMembership, sha256: string | null): Promise<void> {
    await this.domainEvents.emit({
      log: {
        action: 'ORGANIZATION_LOGO_CHANGED',
        actorId: actor.accountId,
        subjectType: 'Organization',
        subjectId: actor.organizationId,
        safeAfter: { sha256 },
      },
    });
  }
}
