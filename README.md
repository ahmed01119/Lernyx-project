# Lernyx

Multi-tenant education platform for independent teachers, tutoring centers and students (offline, online and hybrid teaching).

Requirements, decisions and design: [`docs/requirements.md`](docs/requirements.md).

## Repository layout

| Path              | What                                                                |
| ----------------- | ------------------------------------------------------------------- |
| `apps/api`        | Backend — NestJS modular monolith (Clean Architecture per module)   |
| `apps/web`        | Frontend — Angular (SSR for public pages)                           |
| `packages/shared` | Code shared by both: Zod schemas, types, error and permission codes |
| `docs/`           | Requirements and design document                                    |

## Prerequisites

- Node.js 24 LTS or newer (`.nvmrc`)
- pnpm 11 (`packageManager` in `package.json`)
- Docker (local PostgreSQL and Redis)

## Getting started

```bash
cp .env.example .env        # local settings, never committed
pnpm install
pnpm --filter @edu/shared build
pnpm infra:up               # PostgreSQL 18 + Redis 8 in Docker
pnpm dev:api                # http://localhost:3000/api/v1/health
pnpm dev:web                # http://localhost:4200
```

## Common commands

| Command                             | What it does                    |
| ----------------------------------- | ------------------------------- |
| `pnpm lint`                         | Lint every package              |
| `pnpm typecheck`                    | Type-check every package        |
| `pnpm test`                         | Run all tests                   |
| `pnpm build`                        | Build every package             |
| `pnpm format` / `pnpm format:check` | Format / check formatting       |
| `pnpm infra:down`                   | Stop local PostgreSQL and Redis |

CI (GitHub Actions) runs format check, lint, type-check, tests, build and a dependency audit on every pull request.
