import { z } from 'zod';
import { EventStatus } from '../../../generated/prisma/enums.js';

export const eventResponseSchema = z.strictObject({
  id: z.uuid(),
  title: z.string(),
  description: z.string().nullable(),
  status: z.enum(EventStatus),
  createdAt: z.iso.datetime(),
});

export type EventResponseDto = z.output<typeof eventResponseSchema>;
