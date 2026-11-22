import { z } from 'zod';
import { positiveQuantitySchema } from '../../../common/schemas.js';

// Before any contribution every field may change. After one, only a higher target and the
// description may (data-model edit rules); the service enforces that.
export const updateItemSchema = z
  .strictObject({
    categoryId: z.uuid().optional(),
    unit: z.string().trim().min(1).max(30).optional(),
    description: z.string().trim().min(1).max(1000).optional(),
    targetQuantity: positiveQuantitySchema.optional(),
  })
  .refine((dto) => Object.values(dto).some((value) => value !== undefined), { message: 'Send at least one field to change' });

export type UpdateItemDto = z.output<typeof updateItemSchema>;
