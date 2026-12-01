# syntax=docker/dockerfile:1.7
# Next.js standalone server for Cloud Run (Phase 2, D1/D2).
#
# Build from the repo root:
#   docker build -f ops/cloudrun/Dockerfile -t gpa-app .
#   (or: gcloud builds submit --config ops/cloudrun/cloudbuild.yaml)
#
# The image build never touches a database: it runs `next build` through
# scripts/build.ts only, NOT `pnpm build` (which runs lib/db/migrate and live
# self-checks). Migrations are a separate, explicit step (see README.md).
# No secrets are baked in; Cloud Run injects env / Secret Manager values.

ARG NODE_VERSION=24-bookworm-slim

FROM node:${NODE_VERSION} AS deps
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile

FROM node:${NODE_VERSION} AS builder
WORKDIR /app
RUN corepack enable
COPY --from=deps /app/node_modules ./node_modules
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1 \
    NEXT_OUTPUT_STANDALONE=1
RUN pnpm exec tsx scripts/build.ts

FROM node:${NODE_VERSION} AS runner
WORKDIR /app
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=8080 \
    HOSTNAME=0.0.0.0
RUN groupadd --system --gid 1001 app && useradd --system --uid 1001 --gid app app
COPY --from=builder --chown=app:app /app/.next/standalone ./
COPY --from=builder --chown=app:app /app/.next/static ./.next/static
COPY --from=builder --chown=app:app /app/public ./public
# Migrations ship with the image so a Cloud Run job can run them explicitly.
COPY --from=builder --chown=app:app /app/lib/db/migrations ./lib/db/migrations
USER app
EXPOSE 8080
CMD ["node", "server.js"]
