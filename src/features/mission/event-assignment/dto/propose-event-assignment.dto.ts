import { z } from 'zod';
import { positiveQuantitySchema } from '../../../../common/schemas.js';

// The lead organization proposes part of one organization's declared event stock for one request item.
// The service checks the stock and the item share the event, category and unit, and that neither the
// item's remaining need nor the stock's remaining quantity is exceeded.
export const proposeEventAssignmentSchema = z.strictObject({
  stockContributionId: z.uuid(),
  itemId: z.uuid(),
  quantity: positiveQuantitySchema,
});

export type ProposeEventAssignmentDto = z.output<
  typeof proposeEventAssignmentSchema
>;
