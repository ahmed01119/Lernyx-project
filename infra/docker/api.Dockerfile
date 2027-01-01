# API image (NestJS). Build from the repository root:
#   docker build -f infra/docker/api.Dockerfile -t lernova-api .
# Runs the API by default; the same image runs migrations: `node dist/database/migrate.js`.

FROM node:24-alpine AS base
RUN corepack enable
WORKDIR /repo

FROM base AS build
# Manifests first, so dependency installs are cached until a lockfile or manifest changes.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json apps/api/
COPY packages/shared/package.json packages/shared/
RUN pnpm install --frozen-lockfile --filter api...
COPY packages/shared packages/shared
COPY apps/api apps/api
RUN pnpm --filter @edu/shared build && pnpm --filter api build
# Production dependencies only, with @edu/shared copied in (no workspace links).
RUN pnpm --filter api deploy --prod --legacy /out

FROM node:24-alpine AS runtime
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build --chown=node:node /out ./
# Lesson media folder (MEDIA_STORAGE_DIR); a volume mounted here keeps the node owner.
RUN mkdir -p /app/storage && chown node:node /app/storage
ARG APP_VERSION=dev
ENV APP_VERSION=$APP_VERSION
USER node
EXPOSE 3000
CMD ["node", "dist/main.js"]
