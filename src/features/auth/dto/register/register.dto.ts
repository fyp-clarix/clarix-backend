import { z } from 'zod';
import {
  displayNameSchema,
  emailSchema,
  passwordSchema,
  phoneSchema,
} from '../../../../common/schemas.js';

export const registerSchema = z.strictObject({
  email: emailSchema,
  password: passwordSchema,
  displayName: displayNameSchema,
  phone: phoneSchema.optional(),
});

export type RegisterDto = z.output<typeof registerSchema>;
