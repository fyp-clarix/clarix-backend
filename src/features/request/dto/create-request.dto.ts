import { z } from 'zod';
import { requestItemInputSchema } from './request-item-input.dto.js';
import { requestPlaceInputSchema } from './request-place.dto.js';

// Synthetic needs only: never a real household or beneficiary address. The place is either a shared public place
// (locationId) or a point picked on the map (place, 2026-12-14); exactly one.
export const createRequestSchema = z
  .strictObject({
  title: z.string().trim().min(1).max(200).meta({ example: 'Food packs for evacuees at the stadium relief point' }),
  description: z.string().trim().min(1).max(4000),
  locationId: z.uuid().optional(),
  place: requestPlaceInputSchema.optional(),
  // true: a request for the caller's organization's own shortfall; false: the caller's own request as a member.
  asOrganization: z.boolean().default(false),
  items: z.array(requestItemInputSchema).min(1).max(20),
  })
  .refine((dto) => (dto.locationId === undefined) !== (dto.place === undefined), {
    message: 'Give either a locationId or a place, not both',
    path: ['place'],
  });

export type CreateRequestDto = z.output<typeof createRequestSchema>;
