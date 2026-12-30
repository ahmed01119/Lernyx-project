CREATE TABLE "live_visits" (
	"lesson_id" uuid NOT NULL,
	"session" text NOT NULL,
	"workspace_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"joined_at" timestamp with time zone NOT NULL,
	"last_seen_at" timestamp with time zone NOT NULL,
	CONSTRAINT "live_visits_lesson_id_session_pk" PRIMARY KEY("lesson_id","session")
);
--> statement-breakpoint
ALTER TABLE "live_classes" ADD COLUMN "reminded_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "live_classes" ADD COLUMN "host_seen_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "live_visits" ADD CONSTRAINT "live_visits_lesson_id_live_classes_lesson_id_fk" FOREIGN KEY ("lesson_id") REFERENCES "public"."live_classes"("lesson_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "live_visits" ADD CONSTRAINT "live_visits_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "live_visits" ADD CONSTRAINT "live_visits_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "live_visits_workspace_id_index" ON "live_visits" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "live_visits_user_id_index" ON "live_visits" USING btree ("user_id");--> statement-breakpoint
ALTER TABLE "live_visits" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "live_visits" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "live_visits_own_workspace" ON "live_visits" FOR ALL TO edu_app
  USING ("workspace_id" = app_current_workspace_id())
  WITH CHECK ("workspace_id" = app_current_workspace_id());--> statement-breakpoint
CREATE POLICY "live_visits_platform_admin" ON "live_visits" FOR ALL TO edu_app
  USING (app_is_platform_admin()) WITH CHECK (app_is_platform_admin());--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "live_visits" TO edu_app;
