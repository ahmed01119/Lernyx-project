# Lernova

Multi-tenant education platform for independent teachers, tutoring centers and students (offline, online and hybrid teaching).

Requirements, decisions and design: [`docs/requirements.md`](docs/requirements.md).

Guides: [manual testing](docs/guides/manual-testing.md) · [WhatsApp OTP setup](docs/guides/whatsapp-setup.md) · [live classes setup](docs/guides/live-classes-setup.md).

## Repository layout

| Path              | What                                                                                      |
| ----------------- | ----------------------------------------------------------------------------------------- |
| `apps/api`        | Backend — NestJS modular monolith (Clean Architecture per module)                         |
| `apps/web`        | Frontend — Angular (SSR for public pages)                                                 |
| `apps/mobile`     | Phone app (Android, iPhone) — Capacitor around the student and parent pages of `apps/web` |
| `packages/shared` | Code shared by both: Zod schemas, types, error and permission codes                       |
| `docs/`           | Requirements and design document                                                          |

## Prerequisites

- Node.js 24 LTS, 24.7 or newer (`.nvmrc`; password hashing uses its built-in Argon2)
- pnpm 11 (`packageManager` in `package.json`)
- Docker (local PostgreSQL and Redis)

## Getting started

```bash
cp .env.example .env        # local settings, never committed
pnpm install
pnpm --filter @edu/shared build
pnpm infra:up               # PostgreSQL 18 (port 5434) + Redis 8 in Docker
pnpm db:migrate             # apply database migrations
pnpm dev:api                # http://localhost:3000/api/v1/health
pnpm dev:web                # http://localhost:4200
pnpm dev:worker             # clock jobs (needs Redis 5 or later)
```

## Common commands

| Command                             | What it does                                                                     |
| ----------------------------------- | -------------------------------------------------------------------------------- |
| `pnpm lint`                         | Lint every package                                                               |
| `pnpm typecheck`                    | Type-check every package                                                         |
| `pnpm test`                         | Run all tests                                                                    |
| `pnpm build`                        | Build every package                                                              |
| `pnpm format` / `pnpm format:check` | Format / check formatting                                                        |
| `pnpm infra:down`                   | Stop local PostgreSQL and Redis                                                  |
| `pnpm db:generate`                  | Create a migration from schema changes (then review and extend it; see docs 8.5) |
| `pnpm db:migrate`                   | Apply pending migrations                                                         |

API tests: unit (`*.spec.ts`), e2e (`test/*.e2e-spec.ts`) and integration (`test/integration/*.int-spec.ts`, real PostgreSQL via Testcontainers, so Docker must be running).

CI (GitHub Actions) runs format check, lint, type-check, tests, build and a dependency audit on every pull request.
