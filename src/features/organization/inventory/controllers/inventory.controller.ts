import { Body, Controller, Delete, Get, Header, HttpCode, Param, Patch, Post, Put, Query, UploadedFile } from '@nestjs/common';
import { z } from 'zod';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiParam,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { OrgRoles } from '../../membership/decorators/org-roles.decorator.js';
import { CurrentMembership } from '../../membership/decorators/current-membership.decorator.js';
import type { ActiveMembership } from '../../membership/membership.types.js';
import { InventoryService } from '../inventory.service.js';
import { type ImageUrlResponseDto, imageUrlResponseSchema } from '../../../storage/dto/image-url-response.dto.js';
import { ImageUpload, type UploadedImage, uploadedBytes } from '../../../storage/decorators/image-upload.decorator.js';
import { type ListInventoryQueryDto, listInventoryQuerySchema } from '../dto/list-inventory/list-inventory.dto.js';
import {
  type ListInventoryResponseDto,
  listInventoryResponseSchema,
} from '../dto/list-inventory/list-inventory-response.dto.js';
import { type CreateInventoryDto, createInventorySchema } from '../dto/create-inventory/create-inventory.dto.js';
import { type InventoryItemResponseDto, inventoryItemResponseSchema } from '../dto/inventory-item-response.dto.js';
import { type UpdateInventoryDto, updateInventorySchema } from '../dto/update-inventory/update-inventory.dto.js';

// Every route uses @OrgRoles, so these three responses come from SessionGuard and OrgRolesGuard.
// Put @OrgRoles on each method, not the class: on both it would attach the guard twice.
@Controller('organizations/:orgId/inventory')
// OrgRolesGuard reads :orgId, so no handler declares it; this puts it in the OpenAPI document.
@ApiParam({ name: 'orgId', type: String, format: 'uuid', description: 'The organization' })
@ApiUnauthorizedResponse({ description: 'No valid session' })
@ApiForbiddenResponse({ description: 'Not an active member with the required role, organization not verified, or a bad Origin/CSRF token' })
@ApiNotFoundResponse({ description: 'Organization not found' })
export class InventoryController {
  constructor(private readonly inventoryService: InventoryService) {}

  // Any active member, STAFF included, may read the organization's stock. Returns every row, not a page.
  @Get()
  @OrgRoles()
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: listInventoryResponseSchema })
  listInventory(
    @CurrentMembership() actor: ActiveMembership,
    @Query({ schema: listInventoryQuerySchema }) query: ListInventoryQueryDto,
  ): Promise<ListInventoryResponseDto> {
    return this.inventoryService.listInventory(actor.organizationId, query);
  }

  @Post()
  @OrgRoles('COORDINATOR', 'LEAD_COORDINATOR', 'ORG_ADMIN')
  @ApiCreatedResponse({ standardSchema: inventoryItemResponseSchema })
  @ApiBadRequestResponse({ description: 'Invalid body (an alert level must be above 0), unknown or inactive category, a FUNDS category, a unit the category does not allow, or an unknown location' })
  @ApiConflictResponse({ description: 'The organization already has a row for that item, category, unit and location' })
  createInventory(
    @CurrentMembership() actor: ActiveMembership,
    @Body({ schema: createInventorySchema }) dto: CreateInventoryDto,
  ): Promise<InventoryItemResponseDto> {
    return this.inventoryService.createInventory(actor, dto);
  }

  @Patch(':inventoryId')
  @OrgRoles('COORDINATOR', 'LEAD_COORDINATOR', 'ORG_ADMIN')
  @ApiOkResponse({ standardSchema: inventoryItemResponseSchema })
  @ApiBadRequestResponse({ description: 'Neither field sent, an invalid quantity or alert level, or any other field' })
  @ApiNotFoundResponse({ description: 'Organization, or an inventory row of it, not found' })
  @ApiConflictResponse({ description: 'The row was changed by someone else since it was read' })
  updateInventory(
    @CurrentMembership() actor: ActiveMembership,
    @Param('inventoryId', { schema: z.uuid() }) inventoryId: string,
    @Body({ schema: updateInventorySchema }) dto: UpdateInventoryDto,
  ): Promise<InventoryItemResponseDto> {
    return this.inventoryService.updateInventory(actor, inventoryId, dto);
  }

  // An approximate photo is enough: it helps people recognise the item.
  @Put(':inventoryId/image')
  @OrgRoles('COORDINATOR', 'LEAD_COORDINATOR', 'ORG_ADMIN')
  @ImageUpload()
  @ApiOkResponse({ standardSchema: imageUrlResponseSchema })
  @ApiNotFoundResponse({ description: 'Organization, or an inventory row of it, not found' })
  uploadImage(
    @CurrentMembership() actor: ActiveMembership,
    @Param('inventoryId', { schema: z.uuid() }) inventoryId: string,
    @UploadedFile() file: UploadedImage,
  ): Promise<ImageUrlResponseDto> {
    return this.inventoryService.setImage(actor, inventoryId, uploadedBytes(file));
  }

  @Delete(':inventoryId/image')
  @OrgRoles('COORDINATOR', 'LEAD_COORDINATOR', 'ORG_ADMIN')
  @HttpCode(204)
  @ApiNoContentResponse({ description: 'Picture removed; the category icon shows' })
  @ApiNotFoundResponse({ description: 'Organization, or an inventory row of it, not found' })
  async removeImage(@CurrentMembership() actor: ActiveMembership, @Param('inventoryId', { schema: z.uuid() }) inventoryId: string): Promise<void> {
    await this.inventoryService.removeImage(actor, inventoryId);
  }
}
