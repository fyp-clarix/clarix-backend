import { z } from 'zod';
import { eventResponseSchema } from '../event-response.dto.js';

export const listEventsResponseSchema = z.strictObject({
  items: z.array(eventResponseSchema),
  total: z.number().int(),
  limit: z.number().int(),
  offset: z.number().int(),
});

export type ListEventsResponseDto = z.output<typeof listEventsResponseSchema>;
