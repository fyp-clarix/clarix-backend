import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { InventoryRepository, type InventoryView } from './inventory.repository.js';
import type { InventoryItemResponseDto } from './dto/inventory-item-response.dto.js';
import type { ListInventoryQueryDto } from './dto/list-inventory/list-inventory.dto.js';
import type { ListInventoryResponseDto } from './dto/list-inventory/list-inventory-response.dto.js';
import type { ActiveMembership } from '../membership/membership.types.js';
import type { CreateInventoryDto } from './dto/create-inventory/create-inventory.dto.js';
import type { UpdateInventoryDto } from './dto/update-inventory/update-inventory.dto.js';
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
      // OrganizationInventory_one_row_per_item, which ignores case in the name
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw new ConflictException('This organization already has a row for that item, category, unit and location');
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
        name: row.name,
        unit: row.unit,
        availableQuantity: row.availableQuantity.toString(),
      },
    });

    return toInventoryItemResponse(row);
  }

  // Quantity only: name, category, unit and location are fixed once a row is created.
  @Transactional()
  async updateInventory(
    actor: ActiveMembership,
    inventoryId: string,
    { availableQuantity }: UpdateInventoryDto,
  ): Promise<InventoryItemResponseDto> {
    const row = await this.findRow(actor.organizationId, inventoryId);

    // Compare as decimals, so "5" and "5.000" count as the same quantity.
    const next = new Prisma.Decimal(availableQuantity);
    if (row.availableQuantity.equals(next)) return toInventoryItemResponse(row);

    // Optimistic: refuses if someone changed the quantity since it was read, instead of overwriting it.
    const updated = await this.repository.updateQuantityIfUnchanged(row.id, actor.organizationId, row.availableQuantity, next.toString());
    if (!updated) {
      throw new ConflictException('This inventory row was changed by someone else; reload and try again');
    }

    await this.activityLogService.record({
      action: 'INVENTORY_UPDATED',
      actorId: actor.accountId,
      subjectType: 'OrganizationInventory',
      subjectId: row.id,
      safeBefore: { availableQuantity: row.availableQuantity.toString() },
      safeAfter: { availableQuantity: next.toString() },
    });

    return toInventoryItemResponse(await this.findRow(actor.organizationId, row.id));
  }

  // Scoped to the actor's organization: another organization's row id is a 404.
  private async findRow(organizationId: string, inventoryId: string): Promise<InventoryView> {
    const row = await this.repository.findInOrganization(inventoryId, organizationId);
    if (!row) throw new NotFoundException('Inventory row not found');
    return row;
  }
}
