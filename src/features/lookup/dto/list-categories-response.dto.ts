import { z } from 'zod';
import { ItemType } from '../../../generated/prisma/enums.js';

// Active resource categories (seeded lookup data). allowedUnits lists the units an inventory row
// or request item in this category may use.
export const categorySchema = z.strictObject({
  id: z.uuid(),
  code: z.string().meta({ example: 'FOOD' }),
  name: z.string().meta({ example: 'Food' }),
  supportedType: z.enum(ItemType),
  allowedUnits: z.array(z.string()).meta({ example: ['kg', 'pack'] }),
});

export const listCategoriesResponseSchema = z.strictObject({
  items: z.array(categorySchema),
});

export type ListCategoriesResponseDto = z.output<typeof listCategoriesResponseSchema>;
