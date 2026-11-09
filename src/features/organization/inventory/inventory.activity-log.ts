import { z } from 'zod';

// Activity-log actions written by the inventory feature. Registered in activity-log.types.ts.
// Keep this file free of Nest imports: it may import only zod, Prisma enums and common schemas.

// Decimal(14,3) as a string, so JSON keeps the exact quantity.
const quantity = z.string().regex(/^\d{1,11}(\.\d{1,3})?$/);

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
      unit: z.string().min(1).max(30),
      availableQuantity: quantity,
    }),
  }),
  INVENTORY_UPDATED: z
    .strictObject({
      action: z.literal('INVENTORY_UPDATED'),
      actorId: z.uuid(),
      subjectType: z.literal('OrganizationInventory'),
      subjectId: z.uuid(),
      correlationId: z.uuid().optional(),
      safeBefore: z.strictObject({ availableQuantity: quantity }),
      safeAfter: z.strictObject({ availableQuantity: quantity }),
    })
    .refine((input) => input.safeBefore.availableQuantity !== input.safeAfter.availableQuantity, {
      message: 'An inventory update must change the quantity',
      path: ['safeAfter', 'availableQuantity'],
    }),
} as const;
