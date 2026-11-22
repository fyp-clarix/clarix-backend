import { z } from 'zod';
import { quantitySchema } from '../../../../common/schemas.js';

// One inventory row: returned by the list, create and update. Name, category, unit and location
// are fixed once created; only availableQuantity and lowStockThreshold change.
export const inventoryItemResponseSchema = z.strictObject({
  id: z.uuid(),
  name: z.string(),
  category: z.strictObject({ id: z.uuid(), code: z.string(), name: z.string() }),
  location: z.strictObject({ id: z.uuid(), name: z.string(), publicAddress: z.string() }),
  unit: z.string(),
  // The item's picture; null shows the category icon.
  imageUrl: z.string().nullable(),
  availableQuantity: quantitySchema,
  // At or below this the row is running low; null means no alert level.
  lowStockThreshold: quantitySchema.nullable(),
  updatedAt: z.iso.datetime(),
});

export type InventoryItemResponseDto = z.output<typeof inventoryItemResponseSchema>;
