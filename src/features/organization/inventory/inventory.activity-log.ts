import { z } from 'zod';
import { quantitySchema as quantity } from '../../../common/schemas.js';

// Activity-log actions written by the inventory feature. Registered in activity-log.types.ts.
// Keep this file free of Nest imports: it may import only zod, Prisma enums and common schemas.

const inventoryChange = z.strictObject({
  availableQuantity: quantity.optional(),
  lowStockThreshold: quantity.nullable().optional(),
});

export const inventoryActivityLogActions = {
  INVENTORY_CREATED: z.strictObject({
    action: z.literal('INVENTORY_CREATED'),
    actorId: z.uuid(),
    subjectType: z.literal('OrganizationInventory'),
    subjectId: z.uuid(),
    correlationId: z.uuid().optional(),
    safeAfter: z.strictObject({
      organizationId: z.uuid(),
      categoryId: z.uuid(),
      locationId: z.uuid(),
      name: z.string().min(1).max(100),
      unit: z.string().min(1).max(30),
      availableQuantity: quantity,
      lowStockThreshold: quantity.nullable(),
    }),
  }),
  // Only the fields that changed: the same keys before and after, each with a different value.
  INVENTORY_UPDATED: z
    .strictObject({
      action: z.literal('INVENTORY_UPDATED'),
      actorId: z.uuid(),
      subjectType: z.literal('OrganizationInventory'),
      subjectId: z.uuid(),
      correlationId: z.uuid().optional(),
      safeBefore: inventoryChange,
      safeAfter: inventoryChange,
    })
    .refine(
      ({ safeBefore, safeAfter }) => {
        const keys = Object.keys(safeAfter) as (keyof typeof safeAfter)[];
        return (
          keys.length > 0 &&
          Object.keys(safeBefore).length === keys.length &&
          keys.every((key) => key in safeBefore && safeBefore[key] !== safeAfter[key])
        );
      },
      { message: 'An inventory update must change the quantity or the alert level', path: ['safeAfter'] },
    ),
  // A new picture's SHA-256, or null once removed; never its URL or key.
  INVENTORY_IMAGE_CHANGED: z.strictObject({
    action: z.literal('INVENTORY_IMAGE_CHANGED'),
    actorId: z.uuid(),
    subjectType: z.literal('OrganizationInventory'),
    subjectId: z.uuid(),
    correlationId: z.uuid().optional(),
    safeAfter: z.strictObject({ sha256: z.string().regex(/^[0-9a-f]{64}$/).nullable() }),
  }),
} as const;
