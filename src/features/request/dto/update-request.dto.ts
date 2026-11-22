import { z } from 'zod';

// The request's own fields. Its items are edited one by one; the requester (member or organization) never changes.
export const updateRequestSchema = z
  .strictObject({
    title: z.string().trim().min(1).max(200).optional(),
    description: z.string().trim().min(1).max(4000).optional(),
    locationId: z.uuid().optional(),
  })
  .refine((dto) => Object.values(dto).some((value) => value !== undefined), { message: 'Send at least one field to change' });

export type UpdateRequestDto = z.output<typeof updateRequestSchema>;
