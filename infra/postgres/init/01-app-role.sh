#!/bin/sh
# Runs once, when the local PostgreSQL volume is first created.
# Creates the restricted runtime role used by the API (see apps/api/drizzle/0000_foundation.sql).
set -eu
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" \
  -v app_password="$APP_DB_PASSWORD" <<'SQL'
CREATE ROLE edu_app LOGIN NOSUPERUSER NOBYPASSRLS PASSWORD :'app_password';
SQL
