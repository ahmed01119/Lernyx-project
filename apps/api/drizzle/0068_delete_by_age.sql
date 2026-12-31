-- Hand-written: deleting by age (M11.6, D125, SEC2).

-- Watching history: only the worker, and only what is over 12 months old, whatever asks for it.
GRANT DELETE ON "watch_sessions" TO edu_app;--> statement-breakpoint
CREATE POLICY "watch_sessions_delete_old" ON "watch_sessions" AS RESTRICTIVE FOR DELETE TO edu_app
  USING (app_is_platform_admin() AND "started_at" < now() - interval '12 months');--> statement-breakpoint

-- The activity log stays append-only for the app. This is the one way out of it: it takes no
-- arguments, and drops the months whose last day is over 3 years old.
CREATE FUNCTION drop_old_audit_logs() RETURNS integer
  LANGUAGE plpgsql
  SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp
  -- Dropping a month waits for whoever is writing to the log, and everybody else waits behind it.
  SET lock_timeout = '5s'
  AS $$
DECLARE
  month_name text;
  dropped integer := 0;
BEGIN
  FOR month_name IN
    SELECT c.relname FROM pg_inherits i JOIN pg_class c ON c.oid = i.inhrelid
    WHERE i.inhparent = 'public.audit_logs'::regclass
      AND c.relname ~ '^audit_logs_\d{4}_\d{2}$'
      AND to_date(right(c.relname, 7), 'YYYY_MM') + interval '1 month'
        <= (now() AT TIME ZONE 'UTC') - interval '3 years'
    ORDER BY c.relname
  LOOP
    EXECUTE format('DROP TABLE public.%I', month_name);
    dropped := dropped + 1;
  END LOOP;
  RETURN dropped;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION drop_old_audit_logs() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION drop_old_audit_logs() TO edu_app;
