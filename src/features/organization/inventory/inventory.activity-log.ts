import { z } from 'zod';
import { quantitySchema as quantity } from '../../../common/schemas.js';

// Activity-log actions written by the inventory feature. Registered in activity-log.types.ts.
// Keep this file free of Nest imports: it may import only zod, Prisma enums and common schemas.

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
