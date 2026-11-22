import { z } from 'zod';
import { eventResponseSchema } from '../event-response.dto.js';

// An admin list row: the event, and the organization whose lead invitation is waiting, if any.
// One pending lead invitation at a time, so the list can tell when inviting another is pointless.
export const adminEventListItemSchema = eventResponseSchema.extend({
  pendingLead: z.strictObject({ organizationId: z.uuid(), organizationName: z.string() }).nullable(),
});

export const listEventsResponseSchema = z.strictObject({
  items: z.array(adminEventListItemSchema),
  total: z.number().int(),
  limit: z.number().int(),
  offset: z.number().int(),
});

export type ListEventsResponseDto = z.output<typeof listEventsResponseSchema>;
