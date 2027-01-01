CREATE TYPE "public"."media_kind" AS ENUM('VIDEO', 'DOCUMENT');--> statement-breakpoint
CREATE TYPE "public"."media_status" AS ENUM('UPLOADING', 'PROCESSING', 'READY', 'FAILED');--> statement-breakpoint
CREATE TABLE "lesson_media" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"lesson_id" uuid NOT NULL,
	"media_asset_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "media_assets" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"kind" "media_kind" NOT NULL,
	"status" "media_status" DEFAULT 'UPLOADING' NOT NULL,
	"provider" text NOT NULL,
	"provider_ref" text NOT NULL,
	"file_name" text NOT NULL,
	"content_type" text NOT NULL,
	"size_bytes" bigint NOT NULL,
	"duration_seconds" integer,
	"created_by_user_id" uuid NOT NULL,
	"ready_at" timestamp with time zone,
	"deleted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "lesson_media" ADD CONSTRAINT "lesson_media_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lesson_media" ADD CONSTRAINT "lesson_media_lesson_id_lessons_id_fk" FOREIGN KEY ("lesson_id") REFERENCES "public"."lessons"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lesson_media" ADD CONSTRAINT "lesson_media_media_asset_id_media_assets_id_fk" FOREIGN KEY ("media_asset_id") REFERENCES "public"."media_assets"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media_assets" ADD CONSTRAINT "media_assets_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media_assets" ADD CONSTRAINT "media_assets_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "lesson_media_media_asset_id_index" ON "lesson_media" USING btree ("media_asset_id");--> statement-breakpoint
CREATE INDEX "lesson_media_lesson_id_position_index" ON "lesson_media" USING btree ("lesson_id","position");--> statement-breakpoint
CREATE INDEX "lesson_media_workspace_id_index" ON "lesson_media" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "media_assets_live_by_workspace" ON "media_assets" USING btree ("workspace_id") WHERE "media_assets"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "media_assets_created_by_user_id_index" ON "media_assets" USING btree ("created_by_user_id");--> statement-breakpoint

-- Hand-written below (section 8.5): triggers, row-level security, privileges.
CREATE TRIGGER media_assets_set_updated_at BEFORE UPDATE ON "media_assets"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint

ALTER TABLE "media_assets" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "media_assets" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "lesson_media" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "lesson_media" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

CREATE POLICY "media_assets_own_workspace" ON "media_assets" FOR ALL TO edu_app
  USING ("workspace_id" = app_current_workspace_id())
  WITH CHECK ("workspace_id" = app_current_workspace_id());--> statement-breakpoint
CREATE POLICY "lesson_media_own_workspace" ON "lesson_media" FOR ALL TO edu_app
  USING ("workspace_id" = app_current_workspace_id())
  WITH CHECK ("workspace_id" = app_current_workspace_id());--> statement-breakpoint
CREATE POLICY "media_assets_platform_admin" ON "media_assets" FOR ALL TO edu_app
  USING (app_is_platform_admin()) WITH CHECK (app_is_platform_admin());--> statement-breakpoint
CREATE POLICY "lesson_media_platform_admin" ON "lesson_media" FOR ALL TO edu_app
  USING (app_is_platform_admin()) WITH CHECK (app_is_platform_admin());--> statement-breakpoint

-- Media rows are removed softly; links to lessons are deleted with the file or the lesson.
GRANT SELECT, INSERT, UPDATE ON "media_assets" TO edu_app;--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON "lesson_media" TO edu_app;
