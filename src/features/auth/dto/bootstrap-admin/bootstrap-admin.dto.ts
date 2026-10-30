import { z } from 'zod';
import { registerSchema } from '../register/register.dto.js';

// Registration plus the one-time ADMIN_BOOTSTRAP_TOKEN.
export const bootstrapAdminSchema = registerSchema.extend({
  token: z.string().min(1).max(512).meta({ format: 'password' }),
});

export type BootstrapAdminDto = z.output<typeof bootstrapAdminSchema>;
