import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Param,
  Post,
  StreamableFile,
  UploadedFiles,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiProduces,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { z } from 'zod';
import { CurrentSession } from '../../auth/decorators/current-session.decorator.js';
import type { AuthenticatedSession } from '../../auth/session/session.types.js';
import {
  ImageUpload,
  type UploadedImage,
  uploadedImages,
} from '../../storage/decorators/image-upload.decorator.js';
import {
  type CancelCommitmentDto,
  cancelCommitmentSchema,
} from '../dto/cancel-commitment.dto.js';
import {
  type ItemPortionsDto,
  itemPortionsSchema,
  type MissionResponseDto,
  missionResponseSchema,
} from '../dto/mission-response.dto.js';
import { MissionService } from '../mission.service.js';

// One mission, for whoever is linked to it: the requester, the lead and contributing organizations, its
// volunteers and the system admin. No single organization fits every caller, so these routes use the
// session and the service decides; organization-scoped routes live under /organizations/{orgId}/missions.
@Controller('missions')
@ApiUnauthorizedResponse({ description: 'No valid session' })
export class MissionController {
  constructor(private readonly missionService: MissionService) {}

  @Get(':missionId')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: missionResponseSchema })
  @ApiNotFoundResponse({
    description: 'Mission not found, or not linked to you',
  })
  getMission(
    @CurrentSession() auth: AuthenticatedSession,
    @Param('missionId', { schema: z.uuid() }) missionId: string,
  ): Promise<MissionResponseDto> {
    return this.missionService.getMission(auth, missionId);
  }

  @Get(':missionId/item-portions')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({
    standardSchema: itemPortionsSchema,
    description: "The request item's portions, this mission's marked",
  })
  @ApiNotFoundResponse({
    description: 'Mission not found, or not linked to you',
  })
  getItemPortions(
    @CurrentSession() auth: AuthenticatedSession,
    @Param('missionId', { schema: z.uuid() }) missionId: string,
  ): Promise<ItemPortionsDto> {
    return this.missionService.getItemPortions(auth, missionId);
  }

  // ImageUpload adds the multipart body and the 400 (no photo, too many, not an image) and 413 (over 5 MB) responses.
  @Post(':missionId/completion')
  @HttpCode(200)
  @ImageUpload({ field: 'photos', maxFiles: 5 })
  @ApiOkResponse({ standardSchema: missionResponseSchema })
  @ApiForbiddenResponse({
    description:
      "Not one of the mission's accepted volunteers, or a bad Origin/CSRF token",
  })
  @ApiNotFoundResponse({ description: 'Mission not found' })
  @ApiConflictResponse({
    description:
      'The mission is not in progress, or the portion was already completed or cancelled',
  })
  complete(
    @CurrentSession() auth: AuthenticatedSession,
    @Param('missionId', { schema: z.uuid() }) missionId: string,
    @UploadedFiles() photos: UploadedImage[] | undefined,
  ): Promise<MissionResponseDto> {
    return this.missionService.complete(
      auth,
      missionId,
      uploadedImages(photos),
    );
  }

  @Post(':missionId/cancel')
  @HttpCode(200)
  @ApiOkResponse({ standardSchema: missionResponseSchema })
  @ApiBadRequestResponse({
    description: 'Invalid body: a reason of 1–1000 characters is required',
  })
  @ApiForbiddenResponse({
    description:
      'Not the requester, a lead coordinator of the event lead, or a coordinator of the contributing organization; or a bad Origin/CSRF token',
  })
  @ApiNotFoundResponse({
    description: 'Mission not found, or not linked to you',
  })
  @ApiConflictResponse({
    description: 'The portion was already completed or cancelled',
  })
  cancel(
    @CurrentSession() auth: AuthenticatedSession,
    @Param('missionId', { schema: z.uuid() }) missionId: string,
    @Body({ schema: cancelCommitmentSchema }) dto: CancelCommitmentDto,
  ): Promise<MissionResponseDto> {
    return this.missionService.cancel(auth, missionId, dto);
  }

  // Proof is private: streamed after a permission check, never cached by a shared cache, never a bucket URL.
  @Get(':missionId/proofs/:proofId')
  @Header('Cache-Control', 'private, no-store')
  @ApiProduces('image/webp')
  @ApiOkResponse({ description: 'The proof photo' })
  @ApiNotFoundResponse({
    description: 'Proof not found, or you may not see it',
  })
  async getProof(
    @CurrentSession() auth: AuthenticatedSession,
    @Param('missionId', { schema: z.uuid() }) missionId: string,
    @Param('proofId', { schema: z.uuid() }) proofId: string,
  ): Promise<StreamableFile> {
    const object = await this.missionService.openProof(
      auth,
      missionId,
      proofId,
    );
    return new StreamableFile(object.body, {
      type: object.contentType,
      length: object.byteSize ?? undefined,
    });
  }
}
