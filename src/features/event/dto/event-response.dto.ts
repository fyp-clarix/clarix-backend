import { z } from 'zod';
import { EventStatus } from '../../../generated/prisma/enums.js';

export const eventResponseSchema = z.strictObject({
  id: z.uuid(),
  title: z.string(),
  description: z.string().nullable(),
  status: z.enum(EventStatus),
  // The event's cover picture; null shows the shared illustration.
  coverUrl: z.string().nullable(),
  // Set while the event is featured on the home page hero; null otherwise.
  featuredAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
});

export type EventResponseDto = z.output<typeof eventResponseSchema>;
