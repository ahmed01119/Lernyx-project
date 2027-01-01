-- M2.2b: a student uses a code before the API knows which teacher it belongs to. The API puts the
-- keyed hash of the typed code in the transaction's scope; only the row with that exact hash shows.
-- Reading only: marking the code used happens inside its workspace's scope.
CREATE FUNCTION app_access_code_hash() RETURNS text
  LANGUAGE sql STABLE
  AS $$ SELECT nullif(current_setting('app.access_code_hash', true), '') $$;--> statement-breakpoint
CREATE POLICY "access_codes_typed" ON "access_codes" FOR SELECT TO edu_app
  USING ("code_hash" = app_access_code_hash());
