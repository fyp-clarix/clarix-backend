import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { InventoryRepository, type InventoryView } from './inventory.repository.js';
import type { InventoryItemResponseDto } from './dto/inventory-item-response.dto.js';
import type { ListInventoryQueryDto } from './dto/list-inventory/list-inventory.dto.js';
import type { ListInventoryResponseDto } from './dto/list-inventory/list-inventory-response.dto.js';
import type { ActiveMembership } from '../membership/membership.types.js';
import type { CreateInventoryDto } from './dto/create-inventory/create-inventory.dto.js';
import { Transactional } from '@nestjs-cls/transactional';
import { LookupService } from '../../lookup/lookup.service.js';
import { ItemType } from '../../../generated/prisma/enums.js';
import { Prisma } from '../../../generated/prisma/client.js';
import { ActivityLogService } from '../../activity-log/activity-log.service.js';

// Prisma returns Decimal and Date; the API sends the exact quantity as a string and ISO dates.
function toInventoryItemResponse({ availableQuantity, updatedAt, ...row }: InventoryView): InventoryItemResponseDto {
  return {
    ...row,
    availableQuantity: availableQuantity.toString(),
    updatedAt: updatedAt.toISOString(),
  };
}

@Injectable()
export class InventoryService {
  constructor(
    private readonly repository: InventoryRepository,
    private readonly lookupService: LookupService,
    private readonly activityLogService: ActivityLogService,
  ) {}

  async listInventory(organizationId: string, query: ListInventoryQueryDto): Promise<ListInventoryResponseDto> {
    const { items, total } = await this.repository.findManyByOrganization(organizationId, query);

    return { items: items.map(toInventoryItemResponse), total, limit: query.limit, offset: query.offset };
  }

  // Validates against the lookups before inserting; the unique index catches a duplicate row.
  @Transactional()
  async createInventory(actor: ActiveMembership, dto: CreateInventoryDto): Promise<InventoryItemResponseDto> {
    const category = await this.lookupService.findCategoryById(dto.categoryId);
    
    if (!category || !category.active) throw new BadRequestException('Unknown category');
    if (category.supportedType === ItemType.FUNDS) throw new BadRequestException('Funds are not inventory stock');
    if (!category.allowedUnits.includes(dto.unit)) {
      throw new BadRequestException(`Unit must be one of: ${category.allowedUnits.join(', ')}`);
    }
    if (!(await this.lookupService.findLocationById(dto.locationId))) throw new BadRequestException('Unknown location');

    let row: InventoryView;
    try {
      row = await this.repository.create({ organizationId: actor.organizationId, ...dto });
    } catch (e) {
      // OrganizationInventory @@unique([organizationId, categoryId, unit, locationId])
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw new ConflictException('This organization already has a row for that category, unit and location');
      }
      throw e;
    }

    await this.activityLogService.record({
      action: 'INVENTORY_CREATED',
      actorId: actor.accountId,
      subjectType: 'OrganizationInventory',
      subjectId: row.id,
      safeAfter: {
        organizationId: actor.organizationId,
        categoryId: dto.categoryId,
        locationId: dto.locationId,
        unit: row.unit,
        availableQuantity: row.availableQuantity.toString(),
      },
    });

    return toInventoryItemResponse(row);
  }
}
