import { z } from 'zod';

// The new picture's public URL after an upload.
export const imageUrlResponseSchema = z.strictObject({
  url: z.string().meta({ example: '/api/v1/media/019a4c00-0000-7000-8000-000000000001.webp' }),
});

export type ImageUrlResponseDto = z.output<typeof imageUrlResponseSchema>;
