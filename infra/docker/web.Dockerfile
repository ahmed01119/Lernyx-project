# Web image (Angular SSR server). Build from the repository root:
#   docker build -f infra/docker/web.Dockerfile -t lernova-web .
# The server bundle includes its dependencies, so the runtime image needs no node_modules.

FROM node:24-alpine AS build
RUN corepack enable
WORKDIR /repo
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/web/package.json apps/web/
COPY packages/shared/package.json packages/shared/
RUN pnpm install --frozen-lockfile --filter web...
COPY packages/shared packages/shared
COPY apps/web apps/web
RUN pnpm --filter @edu/shared build && pnpm --filter web exec ng build

FROM node:24-alpine AS runtime
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build --chown=node:node /repo/apps/web/dist/web ./
ARG APP_VERSION=dev
ENV APP_VERSION=$APP_VERSION
USER node
EXPOSE 4000
CMD ["node", "server/server.mjs"]
