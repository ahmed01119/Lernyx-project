CREATE TABLE "lesson_progress" (
	"user_id" uuid NOT NULL,
	"lesson_id" uuid NOT NULL,
	"workspace_id" uuid NOT NULL,
	"course_id" uuid NOT NULL,
	"percent" integer DEFAULT 0 NOT NULL,
	"last_media_id" uuid,
	"completed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "lesson_progress_user_id_lesson_id_pk" PRIMARY KEY("user_id","lesson_id")
);
--> statement-breakpoint
CREATE TABLE "media_progress" (
	"user_id" uuid NOT NULL,
	"media_asset_id" uuid NOT NULL,
	"workspace_id" uuid NOT NULL,
	"lesson_id" uuid NOT NULL,
	"watched_pieces" text DEFAULT '' NOT NULL,
	"watched_seconds" integer DEFAULT 0 NOT NULL,
	"position_seconds" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "media_progress_user_id_media_asset_id_pk" PRIMARY KEY("user_id","media_asset_id")
);
--> statement-breakpoint
CREATE TABLE "watch_sessions" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"media_asset_id" uuid NOT NULL,
	"lesson_id" uuid,
	"auth_session_id" uuid,
	"ip" text,
	"user_agent" text,
	"is_staff" boolean DEFAULT false NOT NULL,
	"watched_seconds" integer DEFAULT 0 NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "lesson_progress" ADD CONSTRAINT "lesson_progress_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lesson_progress" ADD CONSTRAINT "lesson_progress_lesson_id_lessons_id_fk" FOREIGN KEY ("lesson_id") REFERENCES "public"."lessons"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lesson_progress" ADD CONSTRAINT "lesson_progress_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lesson_progress" ADD CONSTRAINT "lesson_progress_course_id_courses_id_fk" FOREIGN KEY ("course_id") REFERENCES "public"."courses"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lesson_progress" ADD CONSTRAINT "lesson_progress_last_media_id_media_assets_id_fk" FOREIGN KEY ("last_media_id") REFERENCES "public"."media_assets"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media_progress" ADD CONSTRAINT "media_progress_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media_progress" ADD CONSTRAINT "media_progress_media_asset_id_media_assets_id_fk" FOREIGN KEY ("media_asset_id") REFERENCES "public"."media_assets"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media_progress" ADD CONSTRAINT "media_progress_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media_progress" ADD CONSTRAINT "media_progress_lesson_id_lessons_id_fk" FOREIGN KEY ("lesson_id") REFERENCES "public"."lessons"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "watch_sessions" ADD CONSTRAINT "watch_sessions_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "watch_sessions" ADD CONSTRAINT "watch_sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "watch_sessions" ADD CONSTRAINT "watch_sessions_media_asset_id_media_assets_id_fk" FOREIGN KEY ("media_asset_id") REFERENCES "public"."media_assets"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "watch_sessions" ADD CONSTRAINT "watch_sessions_lesson_id_lessons_id_fk" FOREIGN KEY ("lesson_id") REFERENCES "public"."lessons"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "lesson_progress_lesson_id_index" ON "lesson_progress" USING btree ("lesson_id");--> statement-breakpoint
CREATE INDEX "lesson_progress_workspace_id_index" ON "lesson_progress" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "lesson_progress_user_id_updated_at_index" ON "lesson_progress" USING btree ("user_id","updated_at");--> statement-breakpoint
CREATE INDEX "media_progress_lesson_id_index" ON "media_progress" USING btree ("lesson_id");--> statement-breakpoint
CREATE INDEX "media_progress_workspace_id_index" ON "media_progress" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "watch_sessions_workspace_id_started_at_index" ON "watch_sessions" USING btree ("workspace_id","started_at");--> statement-breakpoint
CREATE INDEX "watch_sessions_user_id_started_at_index" ON "watch_sessions" USING btree ("user_id","started_at");--> statement-breakpoint
CREATE INDEX "watch_sessions_media_asset_id_index" ON "watch_sessions" USING btree ("media_asset_id");--> statement-breakpoint
CREATE INDEX "watch_sessions_lesson_id_index" ON "watch_sessions" USING btree ("lesson_id") WHERE "watch_sessions"."lesson_id" is not null;--> statement-breakpoint

-- Hand-written (section 8.5): triggers, row-level security, checks and grants.
CREATE TRIGGER media_progress_set_updated_at BEFORE UPDATE ON "media_progress"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
CREATE TRIGGER lesson_progress_set_updated_at BEFORE UPDATE ON "lesson_progress"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
ALTER TABLE "media_progress" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "media_progress" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "lesson_progress" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "lesson_progress" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "watch_sessions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "watch_sessions" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "media_progress_own_workspace" ON "media_progress" FOR ALL TO edu_app
  USING ("workspace_id" = app_current_workspace_id())
  WITH CHECK ("workspace_id" = app_current_workspace_id());--> statement-breakpoint
CREATE POLICY "lesson_progress_own_workspace" ON "lesson_progress" FOR ALL TO edu_app
  USING ("workspace_id" = app_current_workspace_id())
  WITH CHECK ("workspace_id" = app_current_workspace_id());--> statement-breakpoint
CREATE POLICY "watch_sessions_own_workspace" ON "watch_sessions" FOR ALL TO edu_app
  USING ("workspace_id" = app_current_workspace_id())
  WITH CHECK ("workspace_id" = app_current_workspace_id());--> statement-breakpoint
CREATE POLICY "media_progress_platform_admin" ON "media_progress" FOR ALL TO edu_app
  USING (app_is_platform_admin()) WITH CHECK (app_is_platform_admin());--> statement-breakpoint
CREATE POLICY "lesson_progress_platform_admin" ON "lesson_progress" FOR ALL TO edu_app
  USING (app_is_platform_admin()) WITH CHECK (app_is_platform_admin());--> statement-breakpoint
CREATE POLICY "watch_sessions_platform_admin" ON "watch_sessions" FOR ALL TO edu_app
  USING (app_is_platform_admin()) WITH CHECK (app_is_platform_admin());--> statement-breakpoint
ALTER TABLE "media_progress" ADD CONSTRAINT "media_progress_values" CHECK (
  "watched_pieces" ~ '^[01]*$' AND "watched_seconds" >= 0 AND "position_seconds" >= 0
);--> statement-breakpoint
ALTER TABLE "lesson_progress" ADD CONSTRAINT "lesson_progress_percent" CHECK ("percent" BETWEEN 0 AND 100);--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "media_progress" TO edu_app;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "lesson_progress" TO edu_app;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "watch_sessions" TO edu_app;
