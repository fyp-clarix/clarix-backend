import { z } from 'zod';
import { quantitySchema } from '../../../../../common/schemas.js';

// The service also checks that the category is active and not FUNDS, that the unit is one of its
// allowedUnits, and that the location exists.
export const createInventorySchema = z.strictObject({
  categoryId: z.uuid(),
  locationId: z.uuid(),
  name: z.string().trim().min(1).max(100).meta({ example: 'Rice' }),
  unit: z.string().trim().min(1).max(30).meta({ example: 'kg' }),
  availableQuantity: quantitySchema,
});

export type CreateInventoryDto = z.output<typeof createInventorySchema>;
