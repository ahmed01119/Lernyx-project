# Going live

For the owner of Lernova and whoever runs the server (M12.6, D126). Do it in this order. Nothing here happens by itself: a merge into `main` builds the images, and a person puts them on the server.

## 1. What to get first

| What | Notes | Guide |
|---|---|---|
| A domain, and Cloudflare in front of it | Teachers' platforms need `*.<domain>` too | `infra/deploy/README.md` |
| A server: Ubuntu, 4 processor cores and 8 GB of memory to begin with | 3 GB of it are for the malware scanner. Measure it (step 6) before trusting it | Below |
| A managed PostgreSQL 18, in the same place as the server | It can go back to any minute of the last 7 days. Ours in a container cannot | Below |
| An email sender (Resend) and WhatsApp Business | Without both, nobody can sign up: production refuses to print codes | `whatsapp-setup.md` |
| Two storage accounts: files, and backups with another company | | `backups.md` |
| LiveKit, Bunny Stream, Sentry, Firebase | Each can be added later, apart from LiveKit if classes are sold at once | Their own guides |
| The name and address of who answers for Lernova, and `SUPPORT_EMAIL` | Without them there is no privacy page and no terms | `app-publishing.md` |
| `ALERT_EMAIL`, and an account with an uptime service | | `watching.md` |
| A password manager two people can open | For `.env`, and the key of the backups | `backups.md` |

## 2. GitHub, once

1. Settings → Environments → New environment: `production`.
2. In it, tick **Required reviewers** and choose who approves. Deployment branches: `main` only. Turn off "Allow administrators to bypass".
3. Its secrets: `DEPLOY_HOST`, `DEPLOY_USER`, `DEPLOY_SSH_KEY` (a key made for this alone: `ssh-keygen -t ed25519`), and `DEPLOY_KNOWN_HOSTS`, which is what `ssh-keyscan <server>` prints. Compare it with the key the server itself shows.
4. Its variable: `PUBLIC_URL`, e.g. `https://lernova.com`.

**Required reviewers work on a free GitHub plan only while the repository is public.** If it becomes private on a free plan, GitHub drops the environment's secrets and the deploy stops with an error; `deploy.sh` can still be run by hand on the server.

A second environment, `staging`, with its own server and secrets, is the same without reviewers. It takes `develop`.

## 3. The server, once

1. Install Docker with its compose plugin, and git. Let in only ports 22, 80 and 443, and sign in with a key, not a password.
2. Get the code to `/srv/lernova`, owned by the user in `DEPLOY_USER`, who must be in the `docker` group:

   ```sh
   git clone https://github.com/<owner>/<repository> /srv/lernova && cd /srv/lernova
   cp infra/deploy/.env.example infra/deploy/.env && chmod 600 infra/deploy/.env
   ```

3. Fill `.env`. For production: `APP_ENV=production`, `COMPOSE_PROFILES=scan,backup`, `CLAMAV_HOST=clamav`, `IMAGES=ghcr.io/<owner>/lernova`, `API_REPLICAS=2`, `TRUST_PROXY=2` behind Cloudflare, `OTP_WHATSAPP_MODE=cloud_api`, `OTP_EMAIL_MODE=resend`, and **new secrets made on the server**, never the ones from a developer's machine. The API says what is missing and does not start.
4. If the images are refused (`denied`): `docker login ghcr.io` with a token that only reads packages.

### The managed database

1. Make it with PostgreSQL 18, and let in the server's address only.
2. Download its certificate (`CA certificate`) to `infra/deploy/certs/db.crt`, and `chmod 644` it. The connection checks it, so nobody can stand in between.
3. In `.env`, with the address and port the company shows. The database in both is `lernova`, a new one, not the company's own:

   ```sh
   DATABASE_URL=postgres://edu_app:<APP_DB_PASSWORD>@<host>:<port>/lernova?sslmode=verify-full&sslrootcert=/certs/db.crt
   DATABASE_MIGRATION_URL=postgres://doadmin:<its password>@<host>:<port>/lernova?sslmode=verify-full&sslrootcert=/certs/db.crt
   ADMIN_DB=defaultdb
   ```

4. Count the connections: two copies of the API and the worker take up to 3 × `DATABASE_POOL_MAX`, and migrations and backups need a few. DigitalOcean's smallest plan allows 22, so there it is 5, and a larger plan is better.
5. `sh infra/deploy/new-database.sh` makes the database and the restricted user. It needs the `backup` image: set `BACKUP_IMAGE=ghcr.io/<owner>/lernova-backup:production` for it. It ends with `Ready: lernova`.

To go back to a minute, the company makes a **new** database beside the old one: put its address in both lines, then `sh infra/deploy/stack.sh up -d`.

## 4. Putting a version there

1. The pull request into `main` is merged by a person, and CI goes green on `main`.
2. GitHub → Actions → **Deploy** → Run workflow, on `main`. Whoever is a reviewer approves it.
3. It makes a backup, changes the database, starts the new version, and waits for the site, the API and the worker to answer as that version. **If they do not, it puts the earlier version back by itself** and the run fails.

- **Choose a quiet hour, with no exam on.** The site may stop for up to a minute.
- To go back later: the same workflow, with the older commit in `version`. The database's changes stay, so a change that an older version cannot live with must be split over two versions (15.2).
- By hand, on the server: `sh infra/deploy/deploy.sh <commit>`. What is running: `https://<domain>/api/v1/health`.
- Logs and the rest: `sh infra/deploy/stack.sh ps`, `sh infra/deploy/stack.sh logs --tail 100 worker`.

The first time, make yourself the platform's admin: sign up on the site, then `sh infra/deploy/stack.sh run --rm --no-deps api node dist/cli/admin-create.js <your email>`. It prints a key for the authenticator app, so do it where nobody else sees the screen.

## 5. Checks before anybody is let in

- [ ] `https://<domain>/` opens with no certificate warning, and `http://` goes to `https://`.
- [ ] Sign up with a real phone number (code on WhatsApp) and with a real email.
- [ ] `/privacy` and `/terms` carry the right name and address, and somebody read them.
- [ ] A file uploaded by a student opens for the teacher (it was scanned).
- [ ] A video plays on a phone on mobile data, and moves to Bunny's copy within the hour.
- [ ] A live class between two real phones, with a recording.
- [ ] A receipt is sent and approved, and the course opens.
- [ ] `logs backup` ends with `The copy can be restored`.
- [ ] **The full restore was done once on an empty server** (`backups.md`), by the person who would have to do it.
- [ ] Going back to the earlier version was tried once.
- [ ] The uptime service noticed `stack.sh stop worker`, and its message reached a phone.
- [ ] An alert email reached `ALERT_EMAIL`, and did not land in spam.
- [ ] Sentry received an error.
- [ ] `REVIEW_ACCOUNTS` and `REVIEW_CODE` are empty, unless a store is reviewing.
- [ ] `AI_STUDENT_ASSISTANT=off`, until everything in requirements 10.79 is done.
- [ ] `.env` is in the password manager, and is the same as on the server.

## 6. Load

On a server of the same size with an empty database, **never on production**: `load-tests.md`. Write the numbers beside those in requirements 10.86. Too slow: more cores and `API_REPLICAS` first, then the database's size.

## 7. The closed pilot (D31)

Two or three real teachers, with one real course each, for about a month.

- New teachers are let in by the platform's admin, so nobody else can begin to sell. Do not announce the address.
- Ask each of them to run one exam with all their students at once, one live class, and one week of receipts.
- Talk to them every week. Write down what they asked for, what stopped them, and what students wrote to support.
- It passed when a week goes by with no lost answer, no wrong payment, no alert nobody understood, and the teachers want to stay.

## 8. The penetration test (SEC3)

Done by an outside company before the public launch and before the app goes to the stores. Ask for a **web application, API and mobile app test**, with accounts given to them.

- On a copy of production with made-up data, in writing, with dates and an address to call.
- Give them: two teachers' workspaces, and in each a teacher, an assistant with few permissions, a student and a parent; and a platform admin.
- Ask them for, above all: one workspace reading another's data; a student seeing exam answers or marks before time; opening paid content without paying; approving one's own receipt; taking over an account through codes; uploaded files; and the limit of devices.
- Ask for a second test after the fixes, and a letter that says so. Nothing serious may be open at the launch.

## 9. The launch

Teachers first. Centers when M5 is done (rule 13). Then the stores: `app-publishing.md`.

For the first two weeks somebody reads Sentry, the alerts and support every day, and there is a deploy only for a fault.
