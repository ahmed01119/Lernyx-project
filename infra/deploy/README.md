# The server

One server, staging or production, running Docker Compose (`compose.yml`): Caddy in front, the web server (Angular SSR),
the API, the worker, a migration step, Redis, and PostgreSQL unless a managed one is used. Decisions: D59, D76; section 15 of
`docs/requirements.md`.

```
browser → Caddy (HTTPS, security headers)
            ├─ /api/* → api:3000   (NestJS; waits for migrate)
            └─ *      → web:4000   (Angular SSR server)
```

## Images

Built from the repository root:

```sh
docker build -f infra/docker/api.Dockerfile -t lernova-api:local .
docker build -f infra/docker/web.Dockerfile -t lernova-web:local .
docker build -f infra/docker/backup.Dockerfile -t lernova-backup:local .
```

CI builds them on every green run on `develop` (`:staging`) and `main` (`:production`) and pushes them
to GHCR as `ghcr.io/<owner>/lernova-api` and so on, plus a tag per commit (the `images` job in
`.github/workflows/ci.yml`). Nothing is put on a server until a person runs the `Deploy` workflow.

**Going live, new versions and going back: `docs/guides/launch.md`.**

| Script               | What for                                                                            |
| -------------------- | ----------------------------------------------------------------------------------- |
| `stack.sh`           | `docker compose` with this server's settings: `stack.sh ps`, `stack.sh logs worker` |
| `deploy.sh <commit>` | A new version, or an older one. Goes back by itself if it does not come up          |
| `new-database.sh`    | Once, for a managed PostgreSQL                                                      |
| `restore.sh`         | Putting a backup back                                                               |

The API image also runs migrations (`node dist/database/migrate.js`, the `migrate` service) and the
clock jobs (`node dist/worker.js`, the `worker` service). Without the worker nothing fails, but there
are no reminders, live class attendance, waitlist offers passing on or weekly summaries, so check it
is up (`deploy.sh` does): `sh infra/deploy/stack.sh logs worker`.

## Run the stack locally

```sh
cp infra/deploy/.env.example infra/deploy/.env   # then fill the secrets
sh infra/deploy/stack.sh up -d
```

With `HTTP_PORT=8080` the site is at http://localhost:8080. OTP codes are in the API log:
`sh infra/deploy/stack.sh logs api`.

## Settings that matter on a server

| Variable                                         | Why                                                                                                                                                                                      |
| ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SITE_ADDRESS`, `SITE_HOSTS`, `PUBLIC_URL`       | Public host name. A name (not `:80`) makes Caddy fetch an HTTPS certificate. Without a domain: `<ip-with-dashes>.sslip.io`.                                                              |
| `COOKIE_SECURE=true`                             | Auth cookies need HTTPS.                                                                                                                                                                 |
| `TRUST_PROXY`                                    | Proxy hops in front of the API: 1 with Caddy, 2 once Cloudflare is added. Wrong values break per-IP rate limits.                                                                         |
| `API_REPLICAS`                                   | Copies of the API. One uses one processor core; 2 for the launch: `docs/guides/load-tests.md`.                                                                                           |
| `APP_ENV=staging`                                | Allows console OTP delivery; `production` refuses it.                                                                                                                                    |
| `SENTRY_DSN_API`, `SENTRY_DSN_WEB`               | Error reports; empty means off.                                                                                                                                                          |
| `APP_MIN_VERSION_ANDROID`, `APP_MIN_VERSION_IOS` | The oldest phone app still served, e.g. `1.2.0`; empty means every version. Raise it only once the newer app is in the store.                                                            |
| `SUPPORT_EMAIL`                                  | Where people write to Lernova; shown on `/delete-account`. Set it before publishing the app.                                                                                             |
| `OPERATOR_NAME`, `OPERATOR_ADDRESS`              | Who answers for Lernova. `/privacy` and `/terms` exist only once these and `SUPPORT_EMAIL` are set.                                                                                      |
| `REVIEW_ACCOUNTS`, `REVIEW_CODE`                 | Only while a store reviews the app: accounts whose new devices take a fixed code. Empty both afterwards.                                                                                 |
| `PUSH_MODE`, `FIREBASE_SERVICE_ACCOUNT`          | Notifications on the phone app. See `docs/guides/phone-notifications-setup.md`; `off` until then.                                                                                        |
| `FILES_S3_*`                                     | A private S3-compatible bucket files move to once they are a day old (M12.3). Empty: they stay on this server's disk. The key needs to read, write, delete and list in that bucket only. |
| `CLAMAV_HOST`                                    | `clamav`, with `scan` in `COMPOSE_PROFILES`: files are scanned before anyone but their sender opens them (M12.3b). The server needs 3 GB of memory more.                                 |
| `BUNNY_STREAM_*`                                 | Videos in several qualities (M12.3c): `docs/guides/videos-setup.md`. Empty: they play from our own files.                                                                                |
| `LIVEKIT_URL`                                    | Live classes. The web server needs it too: the pages may connect to this address and to no other.                                                                                        |

Backups, and putting one back: `docs/guides/backups.md`. They are off until `COMPOSE_PROFILES` has `backup`
and the `BACKUP_*` settings are filled. `ALERT_EMAIL` hears when a copy was not made.

What else it hears of, and the uptime check to open with an outside service: `docs/guides/watching.md`.

## Teachers' own platforms (M2.5b)

Each teacher's platform is a subdomain, `<address>.<domain>`, of the domain in `PUBLIC_URL`. Before
the first platform goes live on a real domain:

1. DNS: a wildcard record `*.<domain>` pointing at the server, next to the domain itself (in
   Cloudflare, proxied like the main record).
2. HTTPS: one wildcard certificate for `*.<domain>`. Caddy can only obtain it through the DNS
   challenge, which needs a Caddy build with the Cloudflare DNS module and a Cloudflare API token
   limited to that zone (a secret, set on the server only). With Cloudflare's proxy in front, its
   edge certificate covers `*.<domain>` for visitors.
3. `SITE_ADDRESS` lists both names, e.g. `lernova.com, *.lernova.com`, and `SITE_HOSTS` too
   (`lernova.com,*.lernova.com`), so the web server's host check accepts the subdomains.
4. Caddy and Cloudflare must pass the original `Host` header to the API and the web server (both
   do by default): it is how they know which teacher's platform was opened.

Locally nothing is needed: browsers send `*.localhost` to this machine, so a platform opens at
`http://<address>.localhost:4200` with the dev server.

Health: `GET /api/v1/health` (liveness), `GET /api/v1/health/ready` (database and Redis),
`GET /healthz` (web server).
