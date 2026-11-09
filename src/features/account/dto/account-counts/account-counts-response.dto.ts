import { z } from 'zod';

// Totals for the admin dashboard; total covers every status.
export const accountCountsResponseSchema = z.strictObject({
  total: z.number().int(),
  active: z.number().int(),
  suspended: z.number().int(),
  closed: z.number().int(),
});

export type AccountCountsResponseDto = z.output<typeof accountCountsResponseSchema>;
