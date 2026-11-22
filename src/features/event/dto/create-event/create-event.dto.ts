import { z } from 'zod';

// Synthetic scenarios only: an academic simulation, never a real disaster or live appeal.
export const createEventSchema = z.strictObject({
  title: z.string().trim().min(1).max(200).meta({ example: 'Simulated flood relief: Kota Bharu' }),
  description: z.string().trim().max(2000).nullable().optional(),
});

export type CreateEventDto = z.output<typeof createEventSchema>;
