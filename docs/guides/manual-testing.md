# Manual Testing Guide

How to try each milestone step yourself. Automated tests run with `pnpm test`; this guide is for
checking behaviour by hand.

## One-time setup

1. Install [Docker Desktop](https://www.docker.com/products/docker-desktop/) and start it.
2. Install Node.js 24 LTS and pnpm 11 (see the root `README.md`).
3. In VS Code, install the recommended extensions when prompted, at least **REST Client**
   (`humao.rest-client`). It sends the requests in `apps/api/requests/*.http`.
4. From the repository root:

   ```bash
   cp .env.example .env          # only the first time
   pnpm install
   pnpm --filter @edu/shared build
   pnpm infra:up                 # PostgreSQL + Redis in Docker
   pnpm db:migrate               # create / update the database tables
   pnpm dev:api                  # leave this terminal open: OTP codes appear here
   ```

The API listens on `http://localhost:3000/api/v1`.

## M0.3: sign-up, sign-in, devices, sessions

Open `apps/api/requests/auth.http` and click **Send Request** above each block, top to bottom.
Codes are not sent by WhatsApp locally. They appear in the `pnpm dev:api` terminal:

```
WARN [DevOtp] OTP for +201012345678 via WHATSAPP: 123456
```

Requests that need a code ask for it in a prompt.

| # | What you do | What you should see |
|---|---|---|
| 1 | Health check | `200`, `status: ok` |
| 2 | Register with a phone | `201`, `OTP_REQUIRED`, masked number `+2010******78`; a code in the terminal |
| 3 | Enter the code | `200`, `AUTHENTICATED`, an `accessToken` and a `refreshToken` |
| 4 | `GET /me` | Your name, `phoneVerified: true`, `roles: ["STUDENT"]` |
| 5 | Sign in on the same device | `AUTHENTICATED` immediately, **no new code** (no WhatsApp cost) |
| 6 | Sign in on a new device | `OTP_REQUIRED`, `reason: NEW_DEVICE` |
| 7 | Enter that code | `AUTHENTICATED` |
| 8 | List devices | 2 devices; the one you used is `current: true` |
| 9 | Refresh | New `accessToken` and new `refreshToken` |
| 10 | Reuse the old refresh token at once, then after 15 s | First `AUTH_REFRESH_STALE`, then `AUTH_SESSION_REVOKED` |
| 11 | Wrong password | `401 AUTH_INVALID_CREDENTIALS` |
| 12–13 | Forgot password → enter code with a new password | `204`; all devices signed out |
| 14 | Old password, then new password | `401`, then `AUTHENTICATED` |
| 15–16 | Add an email, enter its code | `email` set, `emailVerified: true` |
| 17 | Send invalid data | `400 VALIDATION_FAILED` with a list of field codes |
| 18 | `GET /me` without a token | `401 UNAUTHENTICATED` |

### More things worth trying

- **Device limit:** sign in from 4 different device ids (change `"id"` in request 6 and repeat 6–7).
  The 5th must fail with `403 AUTH_DEVICE_LIMIT_REACHED` and list the 4 devices. No code is sent.
- **Wrong code:** enter a wrong code. You see `attemptsRemaining` count down. After 5 wrong tries,
  even the right code fails with `AUTH_OTP_TOO_MANY_ATTEMPTS`.
- **Resend too soon:** call `POST /auth/otp/resend` with a `verificationId` within 60 seconds:
  `429 AUTH_OTP_RESEND_TOO_SOON` with a `Retry-After` header.
- **Phone formats:** register with `+20 101 234 5678`, `00201012345678` or Arabic digits
  `٠١٠١٢٣٤٥٦٧٨`. They are all the same number.
- **Same number twice:** register an already verified number: `409 AUTH_IDENTIFIER_TAKEN`.
- **Weak password:** `12345678` or `Password123`: `PASSWORD_TOO_COMMON`.

## M0.4: teacher application, staff and permissions

Open `apps/api/requests/workspaces.http` and send the requests top to bottom. Email codes and
invitation emails are not sent locally; they appear in the `pnpm dev:api` terminal:

```
WARN [DevOtp] OTP for hany@example.com via EMAIL: 123456
WARN [DevMail] Email to mona@example.com: دعوة للانضمام إلى ... | Invitation to join ...
```

Approve the teacher after request 7, either through the Super Admin API (`apps/api/requests/admin.http`,
section M0.5 below) or by hand (the second command clears the cached access; this way there is no
trial subscription, so inviting staff answers `SUBSCRIPTION_INACTIVE`):

```bash
docker compose exec postgres psql -U edu -d edu -c "update workspaces set status='ACTIVE' where slug='hany-physics'"
docker compose exec redis redis-cli flushall
```

| # | What you do | What you should see |
|---|---|---|
| 1 | Register a teacher with a phone | `400`, field code `EMAIL_REQUIRED` |
| 2–3 | Register the teacher with an email, enter the code | `AUTHENTICATED` |
| 4 | Check the page address | `available: true` (try `admin`: `SLUG_RESERVED`) |
| 5 | Apply | `201`, `PENDING_APPROVAL` |
| 6 | Open the workspace before approval | `403 WORKSPACE_PENDING_APPROVAL` |
| 7 | My workspaces | One workspace, `PENDING_APPROVAL`, `isOwner: true` |
| — | Approve by hand (commands above) | |
| 8 | My access as owner | `ACTIVE` and every permission |
| 9 | Roles | 6 presets: Support, Finance, Grading, Content, Student affairs, Supervisor |
| 10 | Invite Mona with Support + `reports.view` | `201` and the email in the terminal |
| 11–12 | Mona registers with that email | `AUTHENTICATED` |
| 13–14 | Mona lists and accepts the invitation | One invitation; accepting returns the workspace |
| 15 | Mona's access | Only the Support permissions and `reports.view` |
| 16 | Mona lists members | `403 PERMISSION_DENIED`, `missing: ["members.view"]` |
| 17–18 | Owner gives Mona the Supervisor role and `members.invite` | Works at once, no sign-in needed |
| 19 | Mona invites with the Finance role | `403 CANNOT_GRANT_UNHELD_PERMISSION` |
| 20 | Mona invites with a permission she holds | `201` |
| 21–22 | Supervisor screens | Mona's actions listed, none of the owner's; counts per assistant |
| 23 | Someone else's workspace id | `404 WORKSPACE_NOT_FOUND` |
| 24–25 | Student devices (enrol a student by hand first, see the file) | Devices listed; removal `204` signs that device out |
| 26 | Remove Mona | `204`; her next workspace request gets `404` |

### More things worth trying

- **Rejected application:** set `status='REJECTED', rejection_reason='...'` in SQL, then
  `PATCH /teacher-application` with a fixed name: it goes back to `PENDING_APPROVAL`.
- **Second application:** `POST /teacher-application` again: `409 TEACHER_WORKSPACE_EXISTS`.
- **Student account without email:** a phone-only account that applies gets `403 TEACHER_EMAIL_REQUIRED`.
  Adding and confirming an email (`/me/identifiers`) unlocks it.
- **Expired invitation:** `update workspace_invitations set expires_at = now() - interval '1 day'`,
  then accept: `410 INVITATION_EXPIRED`.
- **Owner protection:** `PATCH` or `DELETE` the owner's member id: `403 OWNER_IMMUTABLE`.

## M0.5: Super Admin, plans, subscriptions, taxonomy

First make yourself a Super Admin:

1. Send requests 1–2 of `apps/api/requests/admin.http` (register and verify `admin@example.com`).
2. In a terminal at the repository root run `pnpm admin:create admin@example.com`. It prints a key.
3. In an authenticator app (Google Authenticator, Microsoft Authenticator, ...) choose
   "Enter a setup key", paste the key, type "time-based". The app shows a 6-digit code.

Then send the rest of `admin.http` top to bottom:

| # | What you do | What you should see |
|---|---|---|
| 3–4 | Sign in, open the dashboard | `403 ADMIN_MFA_REQUIRED` |
| 5 | Enter the authenticator code | `mfaVerified: true` (valid 12 hours on this device) |
| 6 | Dashboard | Counts of users, students, workspaces by status, staff |
| 7–8 | Review queue, approve | `ACTIVE`; an email to the teacher in the terminal; the trial starts |
| 9 | Billing of that workspace | `TRIAL`, 100 students / 10 GB / 1 assistant, ends in 3 months |
| 10–11 | Plans, create "Pro" | The trial plan, then Pro (prices in piasters: 30000 = 300 EGP) |
| 12 | Record an InstaPay payment for 1 month of Pro | Bigger than the trial, so `ACTIVE` at once; the payment is listed |
| 13 | New limits for Pro | Version 2; the running subscription keeps version 1 |
| 14 | Reject an application | Teacher sees the reason in `GET /teacher-application` and can resubmit |
| 15 | Audit log | Every action, with actor type `PLATFORM_ADMIN` for yours |
| 16–17 | Taxonomy, add a subject | 5 systems with stages and grades; the new subject appears at once |
| 18 | A student picks a grade | `gradeLevelId` saved; a teacher account gets `403` |

### More things worth trying

- **Wrong code:** a wrong authenticator code gives `401 ADMIN_MFA_INVALID`; after 5, `429` for 15 minutes.
  The same right code cannot be used twice.
- **Not an admin:** any admin URL with a normal account answers `404`.
- **Assistant limit:** in the trial, invite one assistant (`201`), then a second (`403 PLAN_LIMIT_REACHED`).
- **Renewal / downgrade:** record another month of the same plan: it appears as `next`, starting when
  the current one ends. A smaller plan also waits; a bigger plan starts at once and cancels what waits.
- **Expired subscription:** in SQL,
  `update workspace_subscriptions set starts_at = now() - interval '100 days', ends_at = now() - interval '8 days'`,
  then `docker compose exec redis redis-cli flushall`. Inviting staff gives `403 SUBSCRIPTION_INACTIVE`;
  reading still works.
- **Lost phone:** run `pnpm admin:create admin@example.com` again: a new key, the old one stops working.

### Looking at the data

Connect any PostgreSQL client (for example the VS Code "PostgreSQL" extension or DBeaver) to
`localhost:5434`, database `edu`, user `edu`, password `edu_local_password`. Interesting tables:
`users`, `user_devices`, `user_sessions`, `otp_codes` (codes are stored only as hashes),
`audit_logs`, `workspaces`, `workspace_members`, `workspace_roles`, `workspace_invitations`,
`platform_admins` (keys are encrypted), `platform_plans`, `workspace_subscriptions`, `education_systems`.

### Starting over

```bash
pnpm infra:down
docker volume rm education-platform_postgres-data education-platform_redis-data
pnpm infra:up && pnpm db:migrate
```

Rate limits live in Redis. To clear them without wiping data:
`docker compose exec redis redis-cli flushall`.
