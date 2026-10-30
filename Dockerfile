# syntax=docker/dockerfile:1

# Targets:
#   runtime  the API server (default):        docker build -t clarix-backend .
#   migrate  one-off `prisma migrate deploy`: docker build --target migrate -t clarix-backend-migrate .
# Configuration comes only from the environment at run time (see .env.example); no secrets are baked in.

ARG NODE_VERSION=24

FROM node:${NODE_VERSION}-bookworm-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

FROM deps AS build
COPY tsconfig.json tsconfig.build.json nest-cli.json prisma7.config.ts ./
COPY prisma ./prisma
COPY src ./src
# The generated client is git-ignored and compiled into dist with the rest of src.
RUN npx prisma generate --config prisma7.config.ts \
 && npm run build \
 && npm prune --omit=dev

# Runs the migrations, including the hand-written CHECKs, partial indexes and trigger. Needs DATABASE_URL.
FROM deps AS migrate
COPY prisma7.config.ts ./
COPY prisma ./prisma
USER node
CMD ["npx", "prisma", "migrate", "deploy", "--config", "prisma7.config.ts"]

FROM node:${NODE_VERSION}-bookworm-slim AS runtime
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build --chown=node:node /app/package.json ./
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/dist ./dist
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/api/v1/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"
CMD ["node", "dist/main.js"]
