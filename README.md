# clarix-backend

NestJS API for Clarix, a disaster-relief coordination prototype (final-year project). It owns accounts, sessions, custodial Sepolia wallets and authorization; the frontend is [clarix-frontend](../clarix-frontend).

Status: S0 (accounts, sessions, wallets, admin suspension) is implemented. Later slices are not built yet.

## Stack

NestJS 12, Prisma 7 with PostgreSQL (Supabase in production), ethers v6, zod, vitest, oxlint. Node 24, npm.

## Setup

```bash
npm ci
cp .env.example .env
```

Fill in `.env` (see the comments in [.env.example](.env.example)):

- `DATABASE_URL`: a local or disposable PostgreSQL for development. Never the production database.
- `MASTER_KEY`: `openssl rand -base64 32`. It encrypts every wallet's private key; losing it makes stored keys unrecoverable.
- `ADMIN_BOOTSTRAP_TOKEN` (optional): `openssl rand -base64 48`, used once to create the first `SYSTEM_ADMIN`.

Never commit `.env` or real secrets.

```bash
npx prisma generate --config prisma7.config.ts
npx prisma migrate deploy --config prisma7.config.ts
npm run start:dev
```

The API listens on `http://localhost:3000/api/v1`; Swagger UI is at `http://localhost:3000/api/docs`.

## API (S0)

| Endpoint | Purpose |
|---|---|
| `GET /health` | Liveness check |
| `POST /auth/register` | Create an account and its custodial wallet (does not sign in) |
| `POST /auth/bootstrap-admin` | Create the first admin with `ADMIN_BOOTSTRAP_TOKEN`; refused once one exists |
| `POST /auth/login` / `POST /auth/logout` | Start or end a session |
| `GET /auth/csrf` | CSRF token for the current session |
| `GET /auth/me` | Current account and wallet address |
| `GET /admin/accounts` | List accounts (admin only) |
| `POST /admin/accounts/{id}/suspend` | Suspend an account (admin only) |

Sessions use the HttpOnly `clarix_session` cookie (12 h idle, 7 days absolute). Writes need `X-CSRF-Token` and an origin listed in `FRONTEND_ORIGINS`.

## Scripts

| Command | What it does |
|---|---|
| `npm run start:dev` | Run with watch mode |
| `npm run build` | Compile to `dist/` |
| `npm run lint` | oxlint (type-aware) |
| `npm test` | Unit tests |
| `npm run test:e2e` | End-to-end tests against a disposable PostgreSQL |
| `npm run openapi:export` | Write `openapi.json` (no database needed); the frontend generates its types from it |

The e2e suite truncates every table. Its setup refuses non-local database hosts; never point it at Supabase.

## Layout

- `src/features/`: `auth`, `account`, `admin`, `wallet`, `activity-log`
- `src/common/`, `src/config/`: shared schemas, guards and configuration
- `prisma/schema.prisma`, `prisma/migrations/`: full 30-table schema; only S0 tables are used so far
- `test/`: e2e specs and helpers

## CI and deployment

GitHub Actions ([ci.yml](.github/workflows/ci.yml)) type-checks, lints, runs unit and e2e tests against a Postgres service, and builds on every push to `main` and every pull request. A [Dockerfile](Dockerfile) builds the production image; deployment to a single EC2 host with Docker Compose is planned, not done.

## Security notes

- Wallet private keys are stored only AES-256-GCM encrypted and never returned, logged or written to the activity log.
- Passwords are hashed with argon2; session tokens are stored as SHA-256 hashes.
- Use synthetic data only. No real personal or beneficiary data in the database, fixtures or the blockchain.
