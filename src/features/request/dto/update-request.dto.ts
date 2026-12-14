import { z } from 'zod';
import { requestPlaceInputSchema } from './request-place.dto.js';

// The request's own fields. Its items are edited one by one; the requester (member or organization) never changes.
export const updateRequestSchema = z
  .strictObject({
    title: z.string().trim().min(1).max(200).optional(),
    description: z.string().trim().min(1).max(4000).optional(),
    locationId: z.uuid().optional(),
    // A new point picked on the map (2026-12-14); not together with locationId.
    place: requestPlaceInputSchema.optional(),
  })
  .refine((dto) => dto.locationId === undefined || dto.place === undefined, { message: 'Give either a locationId or a place, not both', path: ['place'] })
  .refine((dto) => Object.values(dto).some((value) => value !== undefined), { message: 'Send at least one field to change' });

export type UpdateRequestDto = z.output<typeof updateRequestSchema>;
