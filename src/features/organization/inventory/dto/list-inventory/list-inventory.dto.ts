import { z } from 'zod';

// Query strings arrive as text, so numbers are coerced here.
export const listInventoryQuerySchema = z.strictObject({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

export type ListInventoryQueryDto = z.output<typeof listInventoryQuerySchema>;
