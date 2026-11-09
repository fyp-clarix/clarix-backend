import { z } from 'zod';
import { quantitySchema } from '../../../../common/schemas.js';

// One inventory row: returned by the list, create and update. Name, category, unit and location
// are fixed once created; only availableQuantity changes.
export const inventoryItemResponseSchema = z.strictObject({
  id: z.uuid(),
  name: z.string(),
  category: z.strictObject({ id: z.uuid(), code: z.string(), name: z.string() }),
  location: z.strictObject({ id: z.uuid(), name: z.string(), publicAddress: z.string() }),
  unit: z.string(),
  availableQuantity: quantitySchema,
  updatedAt: z.iso.datetime(),
});

export type InventoryItemResponseDto = z.output<typeof inventoryItemResponseSchema>;
