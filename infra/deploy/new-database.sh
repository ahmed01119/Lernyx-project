#!/bin/sh
# Once, for a managed PostgreSQL, before the first start (M12.6; docs/guides/launch.md): makes the
# platform's own database and the restricted user the API connects as. Our own container does this by
# itself (infra/postgres/init). Running it again changes that user's password to APP_DB_PASSWORD.
set -eu
here=$(cd "$(dirname "$0")" && pwd)
WITH=backup sh "$here/stack.sh" run --rm --no-deps -T --entrypoint sh backup -eu -s <<'E2'
name=$(echo "$DATABASE_MIGRATION_URL" | sed -E 's#.*://[^/]+/([^?]*).*#\1#')
admin=$(echo "$DATABASE_MIGRATION_URL" | sed -E "s#(://[^/]+/)[^?]*#\1$ADMIN_DB#")
[ "$name" != "$ADMIN_DB" ] || { echo "give the platform a database of its own, not $ADMIN_DB" >&2; exit 1; }
: "${APP_DB_PASSWORD:?}"
psql "$admin" -X -q -v ON_ERROR_STOP=1 -v name="$name" -v app_password="$APP_DB_PASSWORD" <<'SQL'
select rolsuper or rolbypassrls as sees_all, rolsuper or (rolcreatedb and rolcreaterole) as makes
  from pg_roles where rolname = current_user \gset
\if :sees_all
\else
  \warn 'DATABASE_MIGRATION_URL: this user does not have BYPASSRLS, so it could not copy the data'
  select 1/0;
\endif
\if :makes
\else
  \warn 'DATABASE_MIGRATION_URL: this user may not create databases and users'
  select 1/0;
\endif
select format('create database %I', :'name')
  where not exists (select 1 from pg_database where datname = :'name') \gexec
select 'create role edu_app nosuperuser nobypassrls'
  where not exists (select 1 from pg_roles where rolname = 'edu_app') \gexec
alter role edu_app login password :'app_password';
SQL
echo "Ready: $name"
E2
