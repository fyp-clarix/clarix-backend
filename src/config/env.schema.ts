import { z } from 'zod';

const S3_KEYS = ['S3_ENDPOINT', 'S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY', 'MEDIA_PUBLIC_BASE_URL'] as const;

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

  // Uploaded images. "local" keeps files on disk (development and e2e tests, never Supabase);
  // "s3" uses Supabase Storage through its S3-compatible API with storage-only access keys.
  STORAGE_DRIVER: z.enum(['local', 's3']).default('local'),
  STORAGE_LOCAL_DIR: z.string().min(1).default('./var/storage'),
  S3_ENDPOINT: z.url().optional(),
  S3_REGION: z.string().min(1).default('ap-southeast-1'),
  S3_ACCESS_KEY_ID: z.string().min(1).optional(),
  S3_SECRET_ACCESS_KEY: z.string().min(1).optional(),
  // Public read: avatars, logos, event covers, item pictures. Private: completion proof.
  MEDIA_BUCKET: z.string().min(1).default('media'),
  PROOF_BUCKET: z.string().min(1).default('proofs'),
  // Where the public bucket's objects are served from, e.g. https://<project>.supabase.co/storage/v1/object/public/media
  MEDIA_PUBLIC_BASE_URL: z.url().optional(),
}).superRefine((env, ctx) => {
  if (env.STORAGE_DRIVER !== 's3') return;
  for (const key of S3_KEYS) {
    if (!env[key]) ctx.addIssue({ code: 'custom', path: [key], message: `${key} is required when STORAGE_DRIVER=s3` });
  }
});

export type Env = z.infer<typeof envSchema>;
