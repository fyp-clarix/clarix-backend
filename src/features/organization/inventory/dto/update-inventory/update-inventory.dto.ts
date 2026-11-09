import { z } from 'zod';
import { quantitySchema } from '../../../../../common/schemas.js';

// Quantity only: name, category, unit and location are fixed once a row is created (2026-11-04 decision).
export const updateInventorySchema = z.strictObject({
  availableQuantity: quantitySchema,
});

export type UpdateInventoryDto = z.output<typeof updateInventorySchema>;
