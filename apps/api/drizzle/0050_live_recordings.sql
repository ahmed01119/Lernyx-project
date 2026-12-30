CREATE TABLE "live_recordings" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"lesson_id" uuid,
	"media_asset_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"grew_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "live_classes" ADD COLUMN "record" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "live_classes" ADD COLUMN "recording_lesson_id" uuid;--> statement-breakpoint
ALTER TABLE "live_recordings" ADD CONSTRAINT "live_recordings_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "live_recordings" ADD CONSTRAINT "live_recordings_lesson_id_live_classes_lesson_id_fk" FOREIGN KEY ("lesson_id") REFERENCES "public"."live_classes"("lesson_id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "live_recordings" ADD CONSTRAINT "live_recordings_media_asset_id_media_assets_id_fk" FOREIGN KEY ("media_asset_id") REFERENCES "public"."media_assets"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "live_recordings" ADD CONSTRAINT "live_recordings_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "live_recordings_workspace_id_index" ON "live_recordings" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "live_recordings_lesson_id_index" ON "live_recordings" USING btree ("lesson_id");--> statement-breakpoint
CREATE UNIQUE INDEX "live_recordings_media_asset_id_index" ON "live_recordings" USING btree ("media_asset_id");--> statement-breakpoint
CREATE INDEX "live_recordings_user_id_index" ON "live_recordings" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "live_recordings_open" ON "live_recordings" USING btree ("grew_at") WHERE "live_recordings"."finished_at" is null;--> statement-breakpoint
ALTER TABLE "live_classes" ADD CONSTRAINT "live_classes_recording_lesson_id_lessons_id_fk" FOREIGN KEY ("recording_lesson_id") REFERENCES "public"."lessons"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "live_classes_recording_lesson_id_index" ON "live_classes" USING btree ("recording_lesson_id");--> statement-breakpoint
CREATE TRIGGER live_recordings_set_updated_at BEFORE UPDATE ON "live_recordings"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
ALTER TABLE "live_recordings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "live_recordings" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "live_recordings_own_workspace" ON "live_recordings" FOR ALL TO edu_app
  USING ("workspace_id" = app_current_workspace_id())
  WITH CHECK ("workspace_id" = app_current_workspace_id());--> statement-breakpoint
CREATE POLICY "live_recordings_platform_admin" ON "live_recordings" FOR ALL TO edu_app
  USING (app_is_platform_admin()) WITH CHECK (app_is_platform_admin());--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "live_recordings" TO edu_app;
