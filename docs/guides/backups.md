# Backups: setting them up, and putting one back

What is copied, when, and why: requirements 10.86, "M12.2 as built".

## Before launch, once

1. **Open a storage account** with a company other than the one the server is with, and make a private S3-compatible bucket. Turn on versioning, or object lock, for at least 7 days if the company has it: whoever breaks into the server has the key that writes to the bucket, and could delete the copies with it. Deleted copies then stay that much longer, so add those days to what the privacy policy says.
2. Make an access key that reaches this bucket only.
3. In `infra/deploy/.env` on the server:

   ```sh
   COMPOSE_PROFILES=backup   # or scan,backup
   BACKUP_REPOSITORY=s3:https://<endpoint>/<bucket>
   BACKUP_PASSWORD=          # openssl rand -base64 48
   BACKUP_ACCESS_KEY_ID=
   BACKUP_SECRET_ACCESS_KEY=
   ALERT_EMAIL=
   ```

   On staging, set `BACKUP_IMAGE` to the image CI pushed (`ghcr.io/<owner>/lernova-backup:staging`).
4. **Keep a copy of the whole `.env` away from the server**, in a password manager that two people can open. `BACKUP_PASSWORD` opens the copies, and nobody can recover it. `DATA_ENCRYPTION_KEY` opens some of what is inside them.
   If files are in a bucket (`FILES_S3_*`), it must be another bucket than this one, with a key of its own, and `BACKUP_REPOSITORY` must begin with `s3:https://`.
5. Start it. The first copy is made at once, and the first trial restore right after:

   ```sh
   docker compose -f infra/deploy/compose.yml --env-file infra/deploy/.env up -d
   docker compose -f infra/deploy/compose.yml --env-file infra/deploy/.env logs -f backup
   ```

   It should end with `The copy can be restored`.
6. Try a full restore (below) on an empty server before anyone uses the platform.

## Putting a copy back

On a new server: install Docker, get the repository, and put the saved `.env` at `infra/deploy/.env`. **Do not start the site first**: an empty platform would be copied too, and become the newest copy. From the repository root:

```sh
sh infra/deploy/restore.sh          # the newest copy
sh infra/deploy/restore.sh 1798760022   # another one
```

The copies there are, with the number of each:

```sh
docker compose -f infra/deploy/compose.yml --env-file infra/deploy/.env --profile backup run --rm --no-deps backup list
```

The site is down while it works. It opens by itself at the end, once accounts erased since that copy are erased again. If a step fails it stays down: read the message, mend it, and run the same command again.

What was done after the copy is lost: answers, payments, messages. **If only some minutes were lost or spoiled, use the managed database's own "go back to a point in time" first**, and this only when that cannot help.

Afterwards: sign in, open a course, a book and an exam, and delete the old database (`..._before_...`) once all is well. It holds personal data, so do not leave it there.

## When the email comes

`docker compose … logs backup` says why. Most often the storage's key has expired, the bucket is full, or the service is not running. It tries again every hour by itself; to try at once:

```sh
docker compose -f infra/deploy/compose.yml --env-file infra/deploy/.env --profile backup run --rm --no-deps backup copy
```

## With a managed database

Not tried yet; part of M12.6. `DATABASE_MIGRATION_URL` of the `backup` service must point at it, with a user that sees past the row protection (`BYPASSRLS`) and may create databases, or `pg_dump` stops with an error. The role `edu_app` must exist before a restore: `infra/postgres/init/01-app-role.sh`.
