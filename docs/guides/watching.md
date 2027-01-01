# Watching over the server

For whoever runs Lernova (M12.5). Two things tell you that something is wrong, and both are needed:
the server's own emails, and a service outside it, for when the server itself is down.

## The server's emails

They go to `ALERT_EMAIL`, at most once a day for a problem that lasts. They carry no student's name
or number.

| What happened | What to do |
|---|---|
| A job did not finish on time | `sh infra/deploy/stack.sh logs worker`, and look for the job's name |
| Files wait for the malware scan for over 20 minutes | `sh infra/deploy/stack.sh logs clamav`. Until it is back, only the sender opens a new file |
| Over 200 wrong access codes in an hour, or 40 from one internet connection | Somebody may be guessing codes. Each account and device is stopped after 5 wrong tries, so there is no hurry. If it goes on for days, block the address in Cloudflare |
| An admin signed in between 1 and 6 in the morning | Ask the team. If it was nobody, suspend that account and change its password |
| No backup, or a failed one | `docs/guides/backups.md` |

Program errors do not come by email: they are in Sentry.

## The uptime check

A server that is down cannot send an email. Any uptime service will do. It has to check every 5
minutes or more often, and send an email or a message to a phone. Check that its free plan allows
commercial use.

1. Open an account with an email that is **not** on the server's own domain.
2. Add four HTTP checks, each of which expects the answer `200`:

   | Address | What it covers |
   |---|---|
   | `https://<domain>/` | The site |
   | `https://<domain>/t/<a teacher's address>` | A public page with data in it |
   | `https://<domain>/api/v1/health/ready` | The API, its database and Redis |
   | `https://<domain>/api/v1/health/worker` | The worker: notifications, scans and the emails above |

3. Have it tell you after two failed checks in a row: a deploy may cut one.
4. Add its check of the HTTPS certificate, if it has one.
5. Try it: `sh infra/deploy/stack.sh stop worker`, wait 15 minutes for the message, then
   `sh infra/deploy/stack.sh start worker`.
