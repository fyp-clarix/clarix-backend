import { z } from 'zod';

const S3_KEYS = ['S3_ENDPOINT', 'S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY', 'MEDIA_PUBLIC_BASE_URL'] as const;
const SEPOLIA_KEYS = ['SEPOLIA_RPC_URL', 'GAS_WALLET_PRIVATE_KEY'] as const;
const TRANSAK_KEYS = ['TRANSAK_API_KEY', 'TRANSAK_API_SECRET'] as const;
const AUDIT_KEYS = ['SEPOLIA_RPC_URL', 'AUDIT_SIGNER_PRIVATE_KEY'] as const;

// A 32-byte hex private key. Dashboards and wallets differ on the prefix (MetaMask omits it); ethers is given it either way.
const privateKeySchema = (name: string) =>
  z
    .string()
    .regex(/^(0x)?[0-9a-fA-F]{64}$/, { message: `${name} must be a 32-byte hex key` })
    .transform((key) => (key.startsWith('0x') ? key : `0x${key}`));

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
  // Most connections the backend opens at once. A hosted pooler in session mode allows few clients in all (Supabase:
  // 15) and the agents service holds up to 5, so the backend stays at 6; a query waits for a free one, never fails.
  DB_POOL_MAX: z.coerce.number().int().min(1).max(100).default(6),

  // Live updates (S8): Redis pub/sub carries them to every backend instance. rediss:// (TLS) for Upstash, which
  // holds the password: a secret. The e2e suite starts its own throwaway redis-server.
  REDIS_URL: z.url().refine((url) => /^rediss?:\/\//.test(url), { message: 'REDIS_URL must start with redis:// or rediss://' }),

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

  // Reverse proxies in front of the backend, for Express's "trust proxy": the client IP (sent to Transak as
  // x-user-ip) is read from X-Forwarded-For that many hops back. 1 = Caddy in production or the Next.js dev
  // rewrite; 2 = a tunnel in front of either; 0 = called directly. Too high lets a client choose its own IP.
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(1),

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

  // Token transfers. "sepolia" signs real transactions on the Sepolia testnet; mainnet is never configured.
  // "test" is for the e2e suite only, which supplies an in-memory chain (test/e2e/fake-chain.driver.ts).
  CHAIN_DRIVER: z.enum(['sepolia', 'test']).default('sepolia'),
  // Includes the provider's key (Alchemy or Infura): a secret.
  SEPOLIA_RPC_URL: z.url().optional(),
  // The platform's own wallet that pays Sepolia gas for custodied wallets. Test ETH only, never donations.
  GAS_WALLET_PRIVATE_KEY: privateKeySchema('GAS_WALLET_PRIVATE_KEY').optional(),
  // Transak's staging test token (TRNSK) on Sepolia; its decimals are read from the contract.
  TRNSK_TOKEN_ADDRESS: z
    .string()
    .regex(/^0x[0-9a-fA-F]{40}$/)
    .default('0x0c86a754a29714c4fe9c6f1359fa7099ed174c0b'),
  // How long a donate request waits for its receipt; a transfer still pending is left to the sweep. Kept under the
  // Next.js dev proxy's 30 s cut-off (2026-12-03), so the page gets PENDING and keeps its spinner instead of an error.
  DONATION_RECEIPT_TIMEOUT_MS: z.coerce.number().int().min(1000).default(25_000),
  // How often pending donations and provider orders are checked again. Transak orders move only through this
  // check (no webhook, 2026-11-30): a top-up or withdrawal shows up to one interval after Transak finishes.
  PENDING_SWEEP_INTERVAL_MS: z.coerce.number().int().min(5000).default(60_000),

  // On-ramp and off-ramp. "transak" calls Transak's staging API. Production is refused: the project moves
  // no real money. "test" is for the e2e suite only, which supplies a fake (test/e2e/fake-transak.client.ts).
  TRANSAK_DRIVER: z.enum(['transak', 'test']).default('transak'),
  TRANSAK_ENV: z.literal('STAGING', { message: 'Only Transak STAGING is allowed' }).default('STAGING'),
  TRANSAK_API_KEY: z.string().trim().min(1).optional(),
  TRANSAK_API_SECRET: z.string().trim().min(1).optional(),
  // MYR first; switch to another staging currency, labelled as such, if staging refuses MYR.
  TRANSAK_FIAT_CURRENCY: z.string().regex(/^[A-Z]{3}$/).default('MYR'),

  // Activity-log anchoring (S7). "sepolia" anchors batches on the ClarixAnchor contract over SEPOLIA_RPC_URL;
  // "test" is for the e2e suite only, which supplies an in-memory chain. Separate from CHAIN_DRIVER: token
  // transfers and anchors are different contracts and keys.
  AUDIT_CHAIN_DRIVER: z.enum(['sepolia', 'test']).default('sepolia'),
  // The contract's only recorder. Sepolia ETH for gas only; never the gas wallet's key, never holds TRNSK.
  AUDIT_SIGNER_PRIVATE_KEY: privateKeySchema('AUDIT_SIGNER_PRIVATE_KEY').optional(),
  // ClarixAnchor v2 on Sepolia (clarix-contracts/deployments/11155111-v2.json). A new version is a new address,
  // and its batches count from 0 again.
  AUDIT_CONTRACT_ADDRESS: z
    .string()
    .regex(/^0x[0-9a-fA-F]{40}$/)
    .default('0xCB042b9Ef8C4A9b3DdF49EC6F825462FDD8f6bd0'),
  // How often a new batch is anchored (one Sepolia transaction each); a failed one is retried sooner, with backoff.
  AUDIT_ANCHOR_INTERVAL_MS: z.coerce.number().int().min(60_000).default(600_000),

  // The agents service (clarix-agents, 2026-12-01). Optional: without it the backend runs, and the copilot answers 503.
  AGENTS_URL: z.url().optional(),
  // Shared secret the agents service sends on /internal/agent routes ("Authorization: Service <token>").
  AGENT_SERVICE_TOKEN: z.string().min(32).optional(),
  // Signs the short-lived delegated tokens the copilot uses to call the API as the user. Never sent anywhere.
  AGENT_DELEGATION_SECRET: z.string().min(32).optional(),
}).superRefine((env, ctx) => {
  const requireAll = (keys: readonly (keyof typeof env)[], when: string) => {
    for (const key of keys) {
      if (!env[key]) ctx.addIssue({ code: 'custom', path: [key], message: `${key} is required when ${when}` });
    }
  };
  if (env.STORAGE_DRIVER === 's3') requireAll(S3_KEYS, 'STORAGE_DRIVER=s3');
  if (env.CHAIN_DRIVER === 'sepolia') requireAll(SEPOLIA_KEYS, 'CHAIN_DRIVER=sepolia');
  if (env.CHAIN_DRIVER === 'test' && env.NODE_ENV !== 'test') {
    ctx.addIssue({ code: 'custom', path: ['CHAIN_DRIVER'], message: 'CHAIN_DRIVER=test is only for the e2e suite (NODE_ENV=test)' });
  }
  if (env.TRANSAK_DRIVER === 'transak') requireAll(TRANSAK_KEYS, 'TRANSAK_DRIVER=transak');
  if (env.TRANSAK_DRIVER === 'test' && env.NODE_ENV !== 'test') {
    ctx.addIssue({ code: 'custom', path: ['TRANSAK_DRIVER'], message: 'TRANSAK_DRIVER=test is only for the e2e suite (NODE_ENV=test)' });
  }
  if (env.AUDIT_CHAIN_DRIVER === 'sepolia') requireAll(AUDIT_KEYS, 'AUDIT_CHAIN_DRIVER=sepolia');
  if (env.AUDIT_CHAIN_DRIVER === 'test' && env.NODE_ENV !== 'test') {
    ctx.addIssue({ code: 'custom', path: ['AUDIT_CHAIN_DRIVER'], message: 'AUDIT_CHAIN_DRIVER=test is only for the e2e suite (NODE_ENV=test)' });
  }
  // One key, one job: the audit recorder must not be the wallet that tops up gas for custodied wallets.
  if (env.AUDIT_SIGNER_PRIVATE_KEY && env.AUDIT_SIGNER_PRIVATE_KEY.toLowerCase() === env.GAS_WALLET_PRIVATE_KEY?.toLowerCase()) {
    ctx.addIssue({ code: 'custom', path: ['AUDIT_SIGNER_PRIVATE_KEY'], message: 'AUDIT_SIGNER_PRIVATE_KEY must not be the gas wallet key' });
  }
});

export type Env = z.infer<typeof envSchema>;
