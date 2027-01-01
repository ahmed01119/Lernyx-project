CREATE TABLE "workspace_profiles" (
	"workspace_id" uuid PRIMARY KEY NOT NULL,
	"headline" text,
	"bio" text,
	"photo_ref" text,
	"whatsapp" text,
	"facebook_url" text,
	"youtube_url" text,
	"tiktok_url" text,
	"telegram_url" text,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "workspace_profiles" ADD CONSTRAINT "workspace_profiles_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint

-- Hand-written (section 8.5): trigger, row-level security and grants.
CREATE TRIGGER workspace_profiles_set_updated_at BEFORE UPDATE ON "workspace_profiles"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
ALTER TABLE "workspace_profiles" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "workspace_profiles" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "workspace_profiles_own_workspace" ON "workspace_profiles" FOR ALL TO edu_app
  USING ("workspace_id" = app_current_workspace_id())
  WITH CHECK ("workspace_id" = app_current_workspace_id());--> statement-breakpoint
CREATE POLICY "workspace_profiles_platform_admin" ON "workspace_profiles" FOR ALL TO edu_app
  USING (app_is_platform_admin()) WITH CHECK (app_is_platform_admin());--> statement-breakpoint
-- Lengths are checked by the API too; these keep any other writer within the same bounds.
ALTER TABLE "workspace_profiles" ADD CONSTRAINT "workspace_profiles_lengths" CHECK (
  char_length("headline") <= 80 AND char_length("bio") <= 600
  AND "whatsapp" ~ '^\+201[0125][0-9]{8}$'
);--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "workspace_profiles" TO edu_app;
