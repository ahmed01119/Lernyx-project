CREATE TYPE "public"."video_stream_state" AS ENUM('SENDING', 'ENCODING', 'READY', 'FAILED');--> statement-breakpoint
CREATE TABLE "video_streams" (
	"media_asset_id" uuid PRIMARY KEY NOT NULL,
	"workspace_id" uuid NOT NULL,
	"video_id" uuid,
	"state" "video_stream_state" DEFAULT 'SENDING' NOT NULL,
	"tries" smallint DEFAULT 0 NOT NULL,
	"sha256" text,
	"sent_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "video_streams" ADD CONSTRAINT "video_streams_media_asset_id_media_assets_id_fk" FOREIGN KEY ("media_asset_id") REFERENCES "public"."media_assets"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "video_streams" ADD CONSTRAINT "video_streams_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "video_streams_encoding" ON "video_streams" USING btree ("sent_at") WHERE "video_streams"."state" = 'ENCODING';--> statement-breakpoint
CREATE INDEX "video_streams_workspace_id_index" ON "video_streams" USING btree ("workspace_id");--> statement-breakpoint

-- Hand-written below (section 8.5): trigger, row-level security, privileges.
CREATE TRIGGER video_streams_set_updated_at BEFORE UPDATE ON "video_streams"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint

ALTER TABLE "video_streams" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "video_streams" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
-- A workspace reads where its videos play from. Only the worker writes.
CREATE POLICY "video_streams_read" ON "video_streams" FOR SELECT TO edu_app
  USING ("workspace_id" = app_current_workspace_id());--> statement-breakpoint
CREATE POLICY "video_streams_platform_admin" ON "video_streams" FOR ALL TO edu_app
  USING (app_is_platform_admin()) WITH CHECK (app_is_platform_admin());--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "video_streams" TO edu_app;
