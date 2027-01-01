#!/bin/sh
# Fills a fresh stack, copies it, deletes its database and files, and puts them back with the same
# command as on a server. For CI: it refuses to run where infra/deploy/.env exists already.
set -eu
cd "$(dirname "$0")/../.."
ENV=infra/deploy/.env
[ ! -f "$ENV" ] || {
  echo "$ENV exists: this would delete the data of that stack" >&2
  exit 1
}
secret() { openssl rand -hex 32; }
# The copies go to the state volume, which outlives the loss.
sed -e "s/^POSTGRES_PASSWORD=.*/POSTGRES_PASSWORD=$(secret)/" \
  -e "s/^APP_DB_PASSWORD=.*/APP_DB_PASSWORD=$(secret)/" \
  -e "s/^JWT_SECRET=.*/JWT_SECRET=$(secret)/" \
  -e "s/^OTP_PEPPER=.*/OTP_PEPPER=$(secret)/" \
  -e "s/^DATA_ENCRYPTION_KEY=.*/DATA_ENCRYPTION_KEY=$(secret)/" \
  -e 's/^HTTP_PORT=.*/HTTP_PORT=8080/' \
  -e 's/^HTTPS_PORT=.*/HTTPS_PORT=8443/' \
  -e 's/^API_REPLICAS=.*/API_REPLICAS=2/' \
  -e "s/^BACKUP_PASSWORD=.*/BACKUP_PASSWORD=$(secret)/" \
  -e 's#^BACKUP_REPOSITORY=.*#BACKUP_REPOSITORY=/state/repo#' \
  infra/deploy/.env.example > "$ENV"

stack() { docker compose -f infra/deploy/compose.yml --env-file "$ENV" --profile backup "$@"; }
sql() { stack exec -T postgres psql -U edu -d edu -X -q -At -v ON_ERROR_STOP=1 -c "$1"; }
same() { [ "$2" = "$3" ] && echo "ok: $1" || {
  echo "FAILED: $1: expected '$2', found '$3'" >&2
  exit 1
}; }

stack up -d proxy web api worker
sql "insert into users (id, full_name, email, password_hash, created_at) values
  ('01900000-0000-7000-8000-000000000001', 'Stays', 'stays@example.com', 'x', now() - interval '90 days'),
  ('01900000-0000-7000-8000-000000000002', 'Leaves', 'leaves@example.com', 'x', now() - interval '90 days')"
stack exec -T api sh -c 'mkdir -p /app/storage/drill && echo kept > /app/storage/drill/file.txt'

stack run --rm --no-deps backup copy
# Closed after the copy, and long enough ago to be erased by now.
sql "update users set closed_at = now() - interval '40 days' where full_name = 'Leaves'"
stack run --rm --no-deps backup closures
stack run --rm --no-deps backup drill

stack rm -sf proxy web api worker migrate postgres redis
project=$(stack config --format json | jq -r .name)
docker volume rm "${project}_postgres-data" "${project}_media-data"

CONFIRM=yes sh infra/deploy/restore.sh

same 'the account that stayed' stays@example.com \
  "$(sql "select email from users where id = '01900000-0000-7000-8000-000000000001'")"
same 'the account that left is erased again' t \
  "$(sql "select email is null and deleted_at is not null from users where id = '01900000-0000-7000-8000-000000000002'")"
same 'the file' kept "$(stack exec -T api cat /app/storage/drill/file.txt)"
same 'a new file after it' new "$(stack exec -T api sh -c \
  'mkdir /app/storage/after && echo new > /app/storage/after/file.txt && cat /app/storage/after/file.txt')"
curl -fsS --retry 10 --retry-all-errors http://localhost:8080/api/v1/health/ready
# The worker runs its clock jobs with a real Redis.
curl -fsS --retry 30 --retry-delay 5 --retry-all-errors http://localhost:8080/api/v1/health/worker
echo
echo 'Everything came back.'
