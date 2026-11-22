import { z } from 'zod';

// Query strings arrive as text, so numbers are coerced here.
export const listRequestsQuerySchema = z.strictObject({
  eventId: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).default(0),
});

export type ListRequestsQueryDto = z.output<typeof listRequestsQuerySchema>;
