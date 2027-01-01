CREATE TABLE "canned_responses" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"title" text NOT NULL,
	"body" text NOT NULL,
	"created_by_user_id" uuid NOT NULL,
	"updated_by_user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "canned_responses" ADD CONSTRAINT "canned_responses_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "canned_responses" ADD CONSTRAINT "canned_responses_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "canned_responses" ADD CONSTRAINT "canned_responses_updated_by_user_id_users_id_fk" FOREIGN KEY ("updated_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "canned_responses_workspace_id_title_index" ON "canned_responses" USING btree ("workspace_id","title");--> statement-breakpoint
CREATE INDEX "canned_responses_created_by_user_id_index" ON "canned_responses" USING btree ("created_by_user_id");--> statement-breakpoint
CREATE INDEX "canned_responses_updated_by_user_id_index" ON "canned_responses" USING btree ("updated_by_user_id");--> statement-breakpoint
CREATE TRIGGER canned_responses_set_updated_at BEFORE UPDATE ON "canned_responses"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
ALTER TABLE "canned_responses" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "canned_responses" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "canned_responses_own_workspace" ON "canned_responses" FOR ALL TO edu_app
  USING ("workspace_id" = app_current_workspace_id())
  WITH CHECK ("workspace_id" = app_current_workspace_id());--> statement-breakpoint
CREATE POLICY "canned_responses_platform_admin" ON "canned_responses" FOR ALL TO edu_app
  USING (app_is_platform_admin()) WITH CHECK (app_is_platform_admin());--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "canned_responses" TO edu_app;
