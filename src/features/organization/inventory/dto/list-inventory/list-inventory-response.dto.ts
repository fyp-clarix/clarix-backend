import { z } from 'zod';
import { inventoryItemResponseSchema } from '../inventory-item-response.dto.js';

export const listInventoryResponseSchema = z.strictObject({
  items: z.array(inventoryItemResponseSchema),
});

export type ListInventoryResponseDto = z.output<typeof listInventoryResponseSchema>;
