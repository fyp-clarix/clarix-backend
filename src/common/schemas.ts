import { z } from 'zod';

// Normalize before validating; Account.email is VarChar(254) and unique on the normalized form.
export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .pipe(z.email().max(254))
  .meta({ format: 'email', example: 'member@example.com' });

// S0 policy: at least 12 characters, no composition rules. The max bounds Argon2 work per request.
export const passwordSchema = z
  .string()
  .min(12)
  .max(128)
  .meta({ format: 'password' });
