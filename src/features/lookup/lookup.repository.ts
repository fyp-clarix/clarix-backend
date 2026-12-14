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

  // The shared public places only; an organization's own sites are listed by findSites.
  findLocations() {
    return this.txHost.tx.location.findMany({
      where: { organizationId: null, pickedForRequest: false },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      select: locationView,
    });
  }

  // Any location, shared or an organization's site; organizationId says which.
  findLocationById(id: string) {
    return this.txHost.tx.location.findUnique({
      where: { id },
      select: { ...locationView, organizationId: true, pickedForRequest: true },
    });
  }

  findSites(organizationId: string) {
    return this.txHost.tx.location.findMany({
      where: { organizationId },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      select: locationView,
    });
  }

  createSite(organizationId: string, data: { name: string; publicAddress: string; area?: string | null; latitude: number; longitude: number }) {
    return this.txHost.tx.location.create({
      data: { ...data, area: data.area ?? null, organizationId, sourceRef: 'Added by the organization' },
      select: locationView,
    });
  }

  // A point picked on the map for one request (2026-12-14). Its name is the town, or the address when there is none.
  createRequestPlace(data: { publicAddress: string; area?: string | null; latitude: number; longitude: number }) {
    return this.txHost.tx.location.create({
      data: { ...data, name: (data.area ?? data.publicAddress).slice(0, 200), area: data.area ?? null, pickedForRequest: true, sourceRef: 'Picked by the requester' },
      select: { id: true },
    });
  }

  countSites(organizationId: string) {
    return this.txHost.tx.location.count({ where: { organizationId } });
  }
}
