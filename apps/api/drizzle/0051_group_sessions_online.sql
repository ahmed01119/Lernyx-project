CREATE TABLE "group_session_visits" (
	"session_id" uuid NOT NULL,
	"connection" text NOT NULL,
	"workspace_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"joined_at" timestamp with time zone NOT NULL,
	"last_seen_at" timestamp with time zone NOT NULL,
	CONSTRAINT "group_session_visits_session_id_connection_pk" PRIMARY KEY("session_id","connection")
);
--> statement-breakpoint
ALTER TABLE "group_sessions" ADD COLUMN "live_started_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "group_sessions" ADD COLUMN "live_opened_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "group_sessions" ADD COLUMN "live_ended_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "group_sessions" ADD COLUMN "reminded_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "group_sessions" ADD COLUMN "host_seen_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "group_sessions" ADD CONSTRAINT "group_sessions_id_workspace" UNIQUE("id","workspace_id");--> statement-breakpoint
ALTER TABLE "group_session_visits" ADD CONSTRAINT "group_session_visits_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_session_visits" ADD CONSTRAINT "group_session_visits_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_session_visits" ADD CONSTRAINT "group_session_visits_session_fk" FOREIGN KEY ("session_id","workspace_id") REFERENCES "public"."group_sessions"("id","workspace_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "group_session_visits_workspace_id_index" ON "group_session_visits" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "group_session_visits_user_id_index" ON "group_session_visits" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "group_sessions_to_remind" ON "group_sessions" USING btree ("starts_at") WHERE "group_sessions"."reminded_at" is null;--> statement-breakpoint
CREATE INDEX "group_sessions_live" ON "group_sessions" USING btree ("live_opened_at") WHERE "group_sessions"."live_opened_at" is not null and "group_sessions"."live_ended_at" is null;--> statement-breakpoint
ALTER TABLE "group_sessions" ADD CONSTRAINT "group_sessions_live_times" CHECK (("group_sessions"."live_started_at" is null) = ("group_sessions"."live_opened_at" is null)
        and ("group_sessions"."live_ended_at" is null or "group_sessions"."live_opened_at" is not null));--> statement-breakpoint
ALTER TABLE "group_session_visits" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "group_session_visits" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "group_session_visits_own_workspace" ON "group_session_visits" FOR ALL TO edu_app
  USING ("workspace_id" = app_current_workspace_id())
  WITH CHECK ("workspace_id" = app_current_workspace_id());--> statement-breakpoint
CREATE POLICY "group_session_visits_platform_admin" ON "group_session_visits" FOR ALL TO edu_app
  USING (app_is_platform_admin()) WITH CHECK (app_is_platform_admin());--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "group_session_visits" TO edu_app;
