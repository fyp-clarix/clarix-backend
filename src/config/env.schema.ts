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
});

export type Env = z.infer<typeof envSchema>;
