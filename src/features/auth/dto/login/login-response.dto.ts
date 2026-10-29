import { z } from 'zod';

export const loginResponseSchema = z.strictObject({
  
});

export type LoginResponseDto = z.output<typeof loginResponseSchema>
