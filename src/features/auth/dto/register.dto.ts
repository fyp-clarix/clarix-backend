import { z } from 'zod';
import { emailSchema, passwordSchema } from '../../../common/schemas.js';

export const registerSchema = z.strictObject({
  email: emailSchema,
  password: passwordSchema,
});

export type RegisterDto = z.output<typeof registerSchema>;
