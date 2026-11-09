import { z } from 'zod';

// Not paged: an organization holds tens to hundreds of rows, and the workspace totals all of them
// (2026-11-10 decision). Searching, sorting and the low-stock filter happen in the browser.
export const listInventoryQuerySchema = z.strictObject({
  categoryId: z.uuid().optional(),
});

export type ListInventoryQueryDto = z.output<typeof listInventoryQuerySchema>;
