import { z } from 'zod';

export const envSchema = z.object({
  NODE_ENV: z
    .enum(['development', 'test', 'production'])
    .default('development'),

  PORT: z.coerce
    .number()
    .int()
    .min(1)
    .max(65535)
    .default(3000),

  OBSERVE_APP_KEY: z.string().trim().min(1),
  OBSERVE_APP_SECRET: z.string().trim().min(1),

  DATABASE_URL: z.string().min(1),

  FRONTEND_ORIGINS: z
    .string()
    .transform((v) => v.split(',').map((s) => s.trim()).filter(Boolean))
    .pipe(z.array(z.url().transform((u) => new URL(u).origin)).min(1)),

  MASTER_KEY: z
    .base64()
    .refine((v) => Buffer.from(v, 'base64').length === 32, {
      message: 'MASTER_KEY must be 32 bytes, base64-encoded (openssl rand -base64 32)',
    }),
  MASTER_KEY_VERSION: z.coerce.number().int().min(1).default(1),

  ADMIN_BOOTSTRAP_TOKEN: z.string().min(32).optional(),
});

export type Env = z.infer<typeof envSchema>;
