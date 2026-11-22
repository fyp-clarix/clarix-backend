import { z } from 'zod';
import { requestItemInputSchema } from './request-item-input.dto.js';

// Synthetic needs only, at a seeded public place: never a real household or beneficiary address.
export const createRequestSchema = z.strictObject({
  title: z.string().trim().min(1).max(200).meta({ example: 'Food packs for evacuees at the stadium relief point' }),
  description: z.string().trim().min(1).max(4000),
  locationId: z.uuid(),
  // true: a request for the caller's organization's own shortfall; false: the caller's own request as a member.
  asOrganization: z.boolean().default(false),
  items: z.array(requestItemInputSchema).min(1).max(20),
});

export type CreateRequestDto = z.output<typeof createRequestSchema>;
