# Staging stack

One server running Docker Compose (`compose.yml`): Caddy in front, the web server (Angular SSR),
the API, a migration step, PostgreSQL and Redis. Decisions: D59, D76; section 15 of
`docs/requirements.md`.

```
browser → Caddy (HTTPS, security headers)
            ├─ /api/* → api:3000   (NestJS; waits for migrate)
            └─ *      → web:4000   (Angular SSR server)
```

## Images

Built from the repository root:

```sh
docker build -f infra/docker/api.Dockerfile -t lernyx-api:local .
docker build -f infra/docker/web.Dockerfile -t lernyx-web:local .
```

CI builds them on every green run on `develop` and pushes them to GHCR as
`ghcr.io/<owner>/lernyx-api:staging` and `…/lernyx-web:staging`, plus a tag per commit
(the `images` job in `.github/workflows/ci.yml`).

The API image also runs migrations: `node dist/database/migrate.js` (the `migrate` service).

## Run the stack locally

```sh
cp infra/deploy/.env.example infra/deploy/.env   # then fill the secrets
docker compose -f infra/deploy/compose.yml --env-file infra/deploy/.env up -d
```

With `HTTP_PORT=8080` the site is at http://localhost:8080. OTP codes are in the API log:
`docker compose -f infra/deploy/compose.yml --env-file infra/deploy/.env logs api`.

## Settings that matter on a server

| Variable                                   | Why                                                                                                                         |
| ------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------- |
| `SITE_ADDRESS`, `SITE_HOSTS`, `PUBLIC_URL` | Public host name. A name (not `:80`) makes Caddy fetch an HTTPS certificate. Without a domain: `<ip-with-dashes>.sslip.io`. |
| `COOKIE_SECURE=true`                       | Auth cookies need HTTPS.                                                                                                    |
| `TRUST_PROXY`                              | Proxy hops in front of the API: 1 with Caddy, 2 once Cloudflare is added. Wrong values break per-IP rate limits.            |
| `APP_ENV=staging`                          | Allows console OTP delivery; `production` refuses it.                                                                       |
| `SENTRY_DSN_API`, `SENTRY_DSN_WEB`         | Error reports; empty means off.                                                                                             |

Health: `GET /api/v1/health` (liveness), `GET /api/v1/health/ready` (database and Redis),
`GET /healthz` (web server).
