-- Foundation shared by every later migration (hand-written).

-- The API connects as `edu_app`: not the table owner, no SUPERUSER, no BYPASSRLS, so row-level
-- security always applies to it (D36). It is created here without LOGIN; each environment gives it
-- a password (local: infra/postgres/init, production: the managed database console).
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'edu_app') THEN
    CREATE ROLE edu_app NOLOGIN NOSUPERUSER NOBYPASSRLS;
  END IF;
END
$$;
--> statement-breakpoint
GRANT USAGE ON SCHEMA public TO edu_app;
--> statement-breakpoint

-- Tenant scope of the current transaction, set by the API with `set_config(..., true)`.
-- An unset or empty value yields NULL, which matches no row: policies fail closed.
CREATE FUNCTION app_current_workspace_id() RETURNS uuid
  LANGUAGE sql STABLE
  AS $$ SELECT nullif(current_setting('app.workspace_id', true), '')::uuid $$;
--> statement-breakpoint
CREATE FUNCTION app_current_user_id() RETURNS uuid
  LANGUAGE sql STABLE
  AS $$ SELECT nullif(current_setting('app.user_id', true), '')::uuid $$;
--> statement-breakpoint

-- Keeps `updated_at` correct whatever code path writes the row. Attach with:
--   CREATE TRIGGER <table>_set_updated_at BEFORE UPDATE ON <table>
--     FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE FUNCTION set_updated_at() RETURNS trigger
  LANGUAGE plpgsql
  AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END
$$;
--> statement-breakpoint

-- Creates the monthly partitions (UTC months) of a table partitioned by a timestamptz range,
-- from the current month to `months_ahead` months ahead. Idempotent; run by every migration
-- deploy (src/database/migrate.ts). Old partitions are dropped by the retention job.
CREATE FUNCTION ensure_monthly_partitions(parent regclass, months_ahead integer) RETURNS void
  LANGUAGE plpgsql
  AS $$
DECLARE
  first_month timestamp := date_trunc('month', now() AT TIME ZONE 'UTC');
  month_start timestamp;
  i integer;
BEGIN
  FOR i IN 0..months_ahead LOOP
    month_start := first_month + make_interval(months => i);
    EXECUTE format(
      'CREATE TABLE IF NOT EXISTS %I PARTITION OF %s FOR VALUES FROM (%L) TO (%L)',
      parent::text || '_' || to_char(month_start, 'YYYY_MM'),
      parent,
      month_start AT TIME ZONE 'UTC',
      (month_start + interval '1 month') AT TIME ZONE 'UTC'
    );
  END LOOP;
END
$$;
