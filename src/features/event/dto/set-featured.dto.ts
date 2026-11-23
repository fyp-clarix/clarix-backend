import { z } from 'zod';

export const setFeaturedSchema = z.strictObject({
  featured: z.boolean().meta({ example: true }),
});

export type SetFeaturedDto = z.output<typeof setFeaturedSchema>;
