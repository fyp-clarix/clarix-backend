import { TransactionHost } from '@nestjs-cls/transactional';
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma';
import { Injectable } from '@nestjs/common';
import { Prisma } from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../prisma/prisma.service.js';

export const inventoryView = {
  id: true,
  name: true,
  unit: true,
  availableQuantity: true,
  updatedAt: true,
  category: { select: { id: true, code: true, name: true } },
  location: { select: { id: true, name: true, publicAddress: true } },
} satisfies Prisma.OrganizationInventorySelect;

export type InventoryView = Prisma.OrganizationInventoryGetPayload<{ select: typeof inventoryView }>;

type Page = { limit: number; offset: number };

@Injectable()
export class InventoryRepository {
  constructor(
    private readonly txHost: TransactionHost<TransactionalAdapterPrisma<PrismaService>>,
  ) {}

  async findManyByOrganization(organizationId: string, page: Page): Promise<{ items: InventoryView[]; total: number }> {
    const where = { organizationId } satisfies Prisma.OrganizationInventoryWhereInput;
    const [items, total] = await Promise.all([
      this.txHost.tx.organizationInventory.findMany({
        where,
        orderBy: [{ category: { name: 'asc' } }, { name: 'asc' }, { location: { name: 'asc' } }, { unit: 'asc' }, { id: 'asc' }],
        take: page.limit,
        skip: page.offset,
        select: inventoryView,
      }),
      this.txHost.tx.organizationInventory.count({ where }),
    ]);

    return { items, total };
  }

  // Fails with P2002 if the organization already has a row for this item, category, unit and location
  // (the hand-written OrganizationInventory_one_row_per_item index). Decimals are passed as strings.
  create(data: { organizationId: string; categoryId: string; locationId: string; name: string; unit: string; availableQuantity: string }) {
    return this.txHost.tx.organizationInventory.create({
      data,
      select: inventoryView,
    });
  }

  // Scoped to the route's organization, so another organization's row id is not found.
  findInOrganization(id: string, organizationId: string) {
    return this.txHost.tx.organizationInventory.findFirst({
      where: { id, organizationId },
      select: inventoryView,
    });
  }

  // Optimistic: only changes the row if it still holds the quantity the caller read, so a
  // concurrent edit is not silently overwritten and the logged "before" value stays true.
  async updateQuantityIfUnchanged(
    id: string,
    organizationId: string,
    expected: Prisma.Decimal,
    availableQuantity: string,
  ): Promise<boolean> {
    const { count } = await this.txHost.tx.organizationInventory.updateMany({
      where: { id, organizationId, availableQuantity: expected },
      data: { availableQuantity },
    });

    return count === 1;
  }
}
