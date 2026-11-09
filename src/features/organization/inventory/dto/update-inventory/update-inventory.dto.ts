import { z } from 'zod';
import { positiveQuantitySchema, quantitySchema } from '../../../../../common/schemas.js';

// Name, category, unit and location are fixed once a row is created (2026-11-04 decision); the
// quantity and the alert level may change (2026-11-10 decision). Send at least one of them.
export const updateInventorySchema = z
  .strictObject({
    availableQuantity: quantitySchema.optional(),
    // null clears the alert level.
    lowStockThreshold: positiveQuantitySchema.nullable().optional(),
  })
  .refine((dto) => dto.availableQuantity !== undefined || dto.lowStockThreshold !== undefined, {
    message: 'Send availableQuantity, lowStockThreshold or both',
  });

export type UpdateInventoryDto = z.output<typeof updateInventorySchema>;
