# clarix-backend

NestJS API for Clarix, a disaster-relief coordination prototype (final-year project). It owns every operational write and permission check: accounts and sessions, organizations and inventory, events, requests and appeals, allocation and missions, custodial Sepolia wallets and donations (Transak staging), the activity-log anchor, notifications, live updates, reports, and the agent and copilot routes. The frontend is [clarix-frontend](../clarix-frontend); the agents service is [clarix-agents](../clarix-agents).

Status: complete and deployed (2026-12-14). The design lives in the project `docs/` folder.

## Stack

NestJS 12, Prisma 7 with PostgreSQL (Supabase in production), Redis (live updates), ethers v6, zod, vitest, oxlint. Node 24, npm.

## Setup

```bash
npm ci
cp .env.example .env
```

Fill in `.env` (see the comments in [.env.example](.env.example)):

- `DATABASE_URL`: a local or disposable PostgreSQL for development. Never the production database.
- `MASTER_KEY`: `openssl rand -base64 32`. It encrypts every wallet's private key; losing it makes stored keys unrecoverable.
- `REDIS_URL`: required; a local Redis is fine.
- `ADMIN_BOOTSTRAP_TOKEN` (optional): `openssl rand -base64 48`, used once to create the first `SYSTEM_ADMIN`.
- The `*_DRIVER` settings choose local fakes or the real services for storage, the chain, Transak and the audit anchor; `.env.example` lists what each real driver needs. `AGENTS_URL` and `AGENT_SERVICE_TOKEN` connect the agents service.

Never commit `.env` or real secrets.

```bash
npx prisma generate --config prisma7.config.ts
npx prisma migrate deploy --config prisma7.config.ts
npm run start:dev
```

The API listens on `http://localhost:3000/api/v1`; Swagger UI is at `http://localhost:3000/api/docs`.

## API

Swagger UI at `/api/docs` lists every route; `npm run openapi:export` writes the same document to `openapi.json` for the frontend. Sessions use the HttpOnly `clarix_session` cookie (12 h idle, 7 days absolute). Writes need `X-CSRF-Token` and an origin listed in `FRONTEND_ORIGINS`. Live updates stream from `/api/v1/live` (signed in) and `/api/v1/public/live`.

## Scripts

| Command | What it does |
|---|---|
| `npm run start:dev` | Run with watch mode |
| `npm run build` | Compile to `dist/` |
| `npm run lint` | oxlint (type-aware) |
| `npm test` | Unit tests |
| `npm run test:e2e` | End-to-end tests against a disposable PostgreSQL |
| `npm run openapi:export` | Build, then write `openapi.json` (no database needed); the frontend generates its types from it |
| `npm run db:seed:lookup` | Load the lookup data (categories, units) |
| `npm run db:seed:reset` / `db:seed:all` | Reset the database, then drive the demo scenario through the API (with funding and donations). The last chapter plays the copilot and needs `AGENT_SERVICE_TOKEN`, `AGENT_DELEGATION_SECRET` and a `DATABASE_URL` that is the database behind the API; without them it is skipped |

The e2e suite truncates every table; it needs a local PostgreSQL and `redis-server` installed (it starts its own throwaway Redis). Its setup refuses non-local database hosts; never point it at Supabase. `openapi:export` rebuilds `dist/`, which restarts a running `start:dev`.

## Layout

- `src/features/`: one module per domain (`auth`, `account`, `organization`, `event`, `request`, `mission`, `wallet`, `donation`, `payment`, `chain`, `audit`, `activity-log`, `domain-event`, `live`, `notification`, `report`, `agent`, `copilot`, `storage`, `lookup`, `system-health`)
- `src/common/`, `src/config/`: shared schemas, guards and configuration
- `src/seed/`: the demo scenario, driven through the API
- `prisma/schema.prisma`, `prisma/migrations/`: the 37-model schema and its migrations
- `test/`: e2e specs and helpers

## CI and deployment

GitHub Actions ([ci.yml](.github/workflows/ci.yml)) type-checks, lints, runs unit and e2e tests, then publishes the app and migration images to GitHub Container Registry and bumps their tag in [clarix-deploy](../clarix-deploy), which deploys them to the EC2 host.

## Security notes

- Wallet private keys are stored only AES-256-GCM encrypted and never returned, logged or written to the activity log.
- Passwords are hashed with argon2; session tokens are stored as SHA-256 hashes.
- Use synthetic data only. No real personal or beneficiary data in the database, fixtures or the blockchain.
