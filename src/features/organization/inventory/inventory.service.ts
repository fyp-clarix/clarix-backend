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
import { DomainEventService } from '../../domain-event/domain-event.service.js';
import type { NotifySpecInput } from '../../notification/notification.service.js';
import { recipients } from '../../notification/recipients.js';
import { MediaService } from '../../storage/media/media.service.js';
import { StorageService, type MediaUrl } from '../../storage/storage.service.js';

// Prisma returns Decimal and Date; the API sends the exact quantity as a string and ISO dates.
function toInventoryItemResponse({ availableQuantity, lowStockThreshold, updatedAt, imageKey, ...row }: InventoryView, media: MediaUrl): InventoryItemResponseDto {
  return {
    ...row,
    imageUrl: media(imageKey),
    availableQuantity: availableQuantity.toString(),
    lowStockThreshold: lowStockThreshold?.toString() ?? null,
    updatedAt: updatedAt.toISOString(),
  };
}

// Compared as decimals, so "5" and "5.000" are the same; null means no alert level.
function sameThreshold(a: Prisma.Decimal | null, b: string | null): boolean {
  return a === null || b === null ? a === b : a.equals(new Prisma.Decimal(b));
}

// Below the alert level now, and not before: each fall is announced once, not every change while it stays low.
// The alert level is the quantity at or below which a row counts as running low (2026-11-09 decision).
function isLow(quantity: Prisma.Decimal, threshold: Prisma.Decimal | null): boolean {
  return threshold !== null && quantity.lessThanOrEqualTo(threshold);
}

// The organization's stock holders hear when a row falls to or below its alert level, including whoever changed it:
// the alert is about the stock, and the person who just used it up should see it too.
function lowStock(
  organizationId: string,
  row: InventoryView,
  before: { quantity: Prisma.Decimal; threshold: Prisma.Decimal | null },
  after: { quantity: Prisma.Decimal; threshold: Prisma.Decimal | null },
): NotifySpecInput[] {
  if (!isLow(after.quantity, after.threshold) || isLow(before.quantity, before.threshold)) return [];
  return [
    {
      type: 'LOW_STOCK',
      to: [recipients.roles(organizationId, 'ORG_ADMIN', 'LEAD_COORDINATOR', 'COORDINATOR')],
      includeActor: true,
      subjectType: 'OrganizationInventory',
      subjectId: row.id,
      params: { stockName: row.name, availableQuantity: after.quantity.toString(), lowStockThreshold: after.threshold!.toString(), unit: row.unit },
    },
  ];
}

@Injectable()
export class InventoryService {
  constructor(
    private readonly repository: InventoryRepository,
    private readonly lookupService: LookupService,
    private readonly domainEvents: DomainEventService,
    private readonly mediaService: MediaService,
    private readonly storage: StorageService,
  ) {}

  async listInventory(organizationId: string, query: ListInventoryQueryDto): Promise<ListInventoryResponseDto> {
    const items = await this.repository.findManyByOrganization(organizationId, query);

    return { items: items.map((row) => toInventoryItemResponse(row, this.storage.media)) };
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
    // One of the organization's own sites, or a shared place while it has declared none.
    if (!(await this.lookupService.isStockLocation(actor.organizationId, dto.locationId))) throw new BadRequestException('Unknown location');

    let row: InventoryView;
    try {
      row = await this.repository.create({ organizationId: actor.organizationId, ...dto, lowStockThreshold: dto.lowStockThreshold ?? null });
    } catch (e) {
      // OrganizationInventory_one_row_per_item, which ignores case in the name
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw new ConflictException('This organization already has a row for that item, category, unit and location');
      }
      throw e;
    }

    await this.domainEvents.emit({
      log: {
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
          lowStockThreshold: row.lowStockThreshold?.toString() ?? null,
        },
      },
    });

    return toInventoryItemResponse(row, this.storage.media);
  }

  // Changes the quantity, the alert level or both; name, category, unit and location are fixed.
  @Transactional()
  async updateInventory(actor: ActiveMembership, inventoryId: string, dto: UpdateInventoryDto): Promise<InventoryItemResponseDto> {
    const row = await this.findRow(actor.organizationId, inventoryId);

    // Only the fields that really change, so "5" sent for "5.000" is no change and logs nothing.
    const before: { availableQuantity?: string; lowStockThreshold?: string | null } = {};
    const after: { availableQuantity?: string; lowStockThreshold?: string | null } = {};
    if (dto.availableQuantity !== undefined && !row.availableQuantity.equals(new Prisma.Decimal(dto.availableQuantity))) {
      before.availableQuantity = row.availableQuantity.toString();
      after.availableQuantity = new Prisma.Decimal(dto.availableQuantity).toString();
    }
    if (dto.lowStockThreshold !== undefined && !sameThreshold(row.lowStockThreshold, dto.lowStockThreshold)) {
      before.lowStockThreshold = row.lowStockThreshold?.toString() ?? null;
      after.lowStockThreshold = dto.lowStockThreshold === null ? null : new Prisma.Decimal(dto.lowStockThreshold).toString();
    }
    if (Object.keys(after).length === 0) return toInventoryItemResponse(row, this.storage.media);

    // Optimistic: refuses if someone changed the row since it was read, instead of overwriting it.
    const updated = await this.repository.updateIfUnchanged(
      row.id,
      actor.organizationId,
      { availableQuantity: row.availableQuantity, lowStockThreshold: row.lowStockThreshold },
      after,
    );
    if (!updated) {
      throw new ConflictException('This inventory row was changed by someone else; reload and try again');
    }

    await this.domainEvents.emit({
      log: {
        action: 'INVENTORY_UPDATED',
        actorId: actor.accountId,
        subjectType: 'OrganizationInventory',
        subjectId: row.id,
        safeBefore: before,
        safeAfter: after,
      },
      notify: lowStock(
        actor.organizationId,
        row,
        { quantity: row.availableQuantity, threshold: row.lowStockThreshold },
        {
          quantity: after.availableQuantity === undefined ? row.availableQuantity : new Prisma.Decimal(after.availableQuantity),
          threshold: after.lowStockThreshold === undefined ? row.lowStockThreshold : after.lowStockThreshold === null ? null : new Prisma.Decimal(after.lowStockThreshold),
        },
      ),
    });

    return toInventoryItemResponse(await this.findRow(actor.organizationId, row.id), this.storage.media);
  }

  // Moves quantity out of the organization's free stock for an event contribution (S2). Runs in the
  // caller's transaction; the INVENTORY_UPDATED row shares the caller's correlation id.
  // Throws 400 for a row that isn't this organization's, 409 for too little stock or a concurrent change.
  async takeForContribution(
    actor: { accountId: string; organizationId: string },
    inventoryId: string,
    quantity: string,
    correlationId: string,
  ): Promise<InventoryView> {
    const row = await this.repository.findInOrganization(inventoryId, actor.organizationId);
    if (!row) throw new BadRequestException('Unknown inventory row');

    const taken = new Prisma.Decimal(quantity);
    if (taken.greaterThan(row.availableQuantity)) {
      throw new ConflictException(`Not enough ${row.name}: ${row.availableQuantity.toString()} ${row.unit} available`);
    }
    const remaining = row.availableQuantity.minus(taken).toString();

    // Same optimistic check as an edit, so a concurrent edit or contribution can't oversell the row.
    const updated = await this.repository.updateIfUnchanged(
      row.id,
      actor.organizationId,
      { availableQuantity: row.availableQuantity, lowStockThreshold: row.lowStockThreshold },
      { availableQuantity: remaining },
    );
    if (!updated) {
      throw new ConflictException('This inventory row was changed by someone else; reload and try again');
    }

    await this.domainEvents.emit({
      log: {
        action: 'INVENTORY_UPDATED',
        actorId: actor.accountId,
        subjectType: 'OrganizationInventory',
        subjectId: row.id,
        correlationId,
        safeBefore: { availableQuantity: row.availableQuantity.toString() },
        safeAfter: { availableQuantity: remaining },
      },
      notify: lowStock(actor.organizationId, row, { quantity: row.availableQuantity, threshold: row.lowStockThreshold }, { quantity: new Prisma.Decimal(remaining), threshold: row.lowStockThreshold }),
    });

    return row;
  }

  // The row must be this organization's (404 otherwise); the change and its log row commit together.
  async setImage(actor: ActiveMembership, inventoryId: string, upload: Buffer): Promise<{ url: string }> {
    const row = await this.findRow(actor.organizationId, inventoryId);
    return this.mediaService.replace('item', row.id, upload, 'Inventory row not found', (sha256) => this.logImage(actor, row.id, sha256));
  }

  async removeImage(actor: ActiveMembership, inventoryId: string): Promise<void> {
    const row = await this.findRow(actor.organizationId, inventoryId);
    await this.mediaService.remove('item', row.id, 'Inventory row not found', (sha256) => this.logImage(actor, row.id, sha256));
  }

  private async logImage(actor: ActiveMembership, inventoryId: string, sha256: string | null): Promise<void> {
    await this.domainEvents.emit({
      log: {
        action: 'INVENTORY_IMAGE_CHANGED',
        actorId: actor.accountId,
        subjectType: 'OrganizationInventory',
        subjectId: inventoryId,
        safeAfter: { sha256 },
      },
    });
  }

  // Scoped to the actor's organization: another organization's row id is a 404.
  private async findRow(organizationId: string, inventoryId: string): Promise<InventoryView> {
    const row = await this.repository.findInOrganization(inventoryId, organizationId);
    if (!row) throw new NotFoundException('Inventory row not found');
    return row;
  }
}
