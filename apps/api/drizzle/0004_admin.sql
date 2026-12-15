CREATE TABLE "platform_admins" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"totp_secret" text NOT NULL,
	"totp_last_step" integer,
	"disabled_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "platform_admins" ADD CONSTRAINT "platform_admins_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint

-- Hand-written below: trigger, Super Admin row-level security, privileges.

CREATE TRIGGER platform_admins_set_updated_at BEFORE UPDATE ON "platform_admins"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint

-- Set by the API only after AdminGuard verified a Super Admin with a TOTP-checked session.
CREATE FUNCTION app_is_platform_admin() RETURNS boolean
  LANGUAGE sql STABLE
  AS $$ SELECT coalesce(current_setting('app.platform_admin', true), '') = 'on' $$;--> statement-breakpoint

-- Super Admin sees and manages every workspace. Permissive policies are OR-ed with the
-- workspace policies, so tenant access is unchanged. Every table with RLS needs one of these
-- (checked by the schema-conventions test).
CREATE POLICY "workspace_members_platform_admin" ON "workspace_members" FOR ALL TO edu_app
  USING (app_is_platform_admin()) WITH CHECK (app_is_platform_admin());--> statement-breakpoint
CREATE POLICY "workspace_roles_platform_admin" ON "workspace_roles" FOR ALL TO edu_app
  USING (app_is_platform_admin()) WITH CHECK (app_is_platform_admin());--> statement-breakpoint
CREATE POLICY "workspace_member_roles_platform_admin" ON "workspace_member_roles" FOR ALL TO edu_app
  USING (app_is_platform_admin()) WITH CHECK (app_is_platform_admin());--> statement-breakpoint
CREATE POLICY "workspace_invitations_platform_admin" ON "workspace_invitations" FOR ALL TO edu_app
  USING (app_is_platform_admin()) WITH CHECK (app_is_platform_admin());--> statement-breakpoint
CREATE POLICY "workspace_students_platform_admin" ON "workspace_students" FOR ALL TO edu_app
  USING (app_is_platform_admin()) WITH CHECK (app_is_platform_admin());--> statement-breakpoint
-- The audit log stays append-only: the Super Admin reads everything, writes only through the
-- existing insert policy (rows of the transaction's own scope).
CREATE POLICY "audit_logs_platform_admin" ON "audit_logs" FOR SELECT TO edu_app
  USING (app_is_platform_admin());--> statement-breakpoint

-- Admins are created from the command line; the API reads them and records used TOTP steps.
GRANT SELECT, INSERT, UPDATE ON "platform_admins" TO edu_app;
