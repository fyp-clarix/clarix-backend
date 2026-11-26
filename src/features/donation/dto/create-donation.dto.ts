import { z } from 'zod';
import { positiveQuantitySchema } from '../../../common/schemas.js';

// A donation of TRNSK to one funds item, from the donor's own personal wallet. The amount uses the same
// rules as the item's target (at most 3 decimal places). The service checks it fits what the item still
// needs, counting pending donations, and what the wallet holds.
export const createDonationSchema = z.strictObject({
  amount: positiveQuantitySchema.meta({ example: '150' }),
});

export type CreateDonationDto = z.output<typeof createDonationSchema>;
