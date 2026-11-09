import { z } from 'zod';
import { inventoryItemResponseSchema } from '../inventory-item-response.dto.js';

export const listInventoryResponseSchema = z.strictObject({
  items: z.array(inventoryItemResponseSchema),
  total: z.number().int(),
  limit: z.number().int(),
  offset: z.number().int(),
});

export type ListInventoryResponseDto = z.output<typeof listInventoryResponseSchema>;
