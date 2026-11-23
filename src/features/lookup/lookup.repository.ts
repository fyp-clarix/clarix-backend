import { TransactionHost } from '@nestjs-cls/transactional';
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma';
import { Injectable } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';

export const categoryView = {
  id: true,
  code: true,
  name: true,
  supportedType: true,
  allowedUnits: true,
} satisfies Prisma.ResourceCategorySelect;

export type CategoryView = Prisma.ResourceCategoryGetPayload<{ select: typeof categoryView }>;

export const locationView = {
  id: true,
  name: true,
  publicAddress: true,
  area: true,
  latitude: true,
  longitude: true,
} satisfies Prisma.LocationSelect;

export type LocationView = Prisma.LocationGetPayload<{ select: typeof locationView }>;

// Categories and locations are small seeded tables, so lists are not paginated.
@Injectable()
export class LookupRepository {
  constructor(
    private readonly txHost: TransactionHost<TransactionalAdapterPrisma<PrismaService>>,
  ) {}

  findActiveCategories() {
    return this.txHost.tx.resourceCategory.findMany({
      where: { active: true },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      select: categoryView,
    });
  }

  // Includes inactive categories, so callers can refuse them with a clear message.
  findCategoryById(id: string) {
    return this.txHost.tx.resourceCategory.findUnique({
      where: { id },
      select: { ...categoryView, active: true },
    });
  }

  findLocations() {
    return this.txHost.tx.location.findMany({
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      select: locationView,
    });
  }

  findLocationById(id: string) {
    return this.txHost.tx.location.findUnique({
      where: { id },
      select: locationView,
    });
  }
}
