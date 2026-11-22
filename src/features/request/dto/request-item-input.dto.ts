import { z } from 'zod';
import { positiveQuantitySchema } from '../../../common/schemas.js';

// One requested item. Its type (GOODS, SERVICE or FUNDS) comes from the category, so it isn't sent;
// the unit must be one of the category's allowedUnits (TRNSK for funds). The service checks both.
export const requestItemInputSchema = z.strictObject({
  categoryId: z.uuid(),
  description: z.string().trim().min(1).max(1000).meta({ example: 'Family food packs for evacuees' }),
  targetQuantity: positiveQuantitySchema,
  unit: z.string().trim().min(1).max(30).meta({ example: 'pack' }),
});

export type RequestItemInputDto = z.output<typeof requestItemInputSchema>;
