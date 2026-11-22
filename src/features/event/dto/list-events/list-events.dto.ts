import { z } from 'zod';
import { EventStatus } from '../../../../generated/prisma/enums.js';

// Query strings arrive as text, so numbers are coerced here. Without ?status, every event.
export const listEventsQuerySchema = z.strictObject({
  status: z.enum(EventStatus).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).default(0),
});

export type ListEventsQueryDto = z.output<typeof listEventsQuerySchema>;
