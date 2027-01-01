ALTER TYPE "public"."lesson_kind" ADD VALUE 'LIVE';--> statement-breakpoint
CREATE TABLE "live_classes" (
	"lesson_id" uuid PRIMARY KEY NOT NULL,
	"workspace_id" uuid NOT NULL,
	"starts_at" timestamp with time zone,
	"duration_minutes" integer DEFAULT 60 NOT NULL,
	"started_at" timestamp with time zone,
	"opened_at" timestamp with time zone,
	"ended_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "live_classes_duration" CHECK ("live_classes"."duration_minutes" between 10 and 300),
	CONSTRAINT "live_classes_opened" CHECK (("live_classes"."started_at" is null) = ("live_classes"."opened_at" is null)),
	CONSTRAINT "live_classes_ended" CHECK ("live_classes"."ended_at" is null or "live_classes"."opened_at" is not null)
);
--> statement-breakpoint
ALTER TABLE "live_classes" ADD CONSTRAINT "live_classes_lesson_id_lessons_id_fk" FOREIGN KEY ("lesson_id") REFERENCES "public"."lessons"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "live_classes" ADD CONSTRAINT "live_classes_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "live_classes_workspace_id_index" ON "live_classes" USING btree ("workspace_id");--> statement-breakpoint
CREATE TRIGGER live_classes_set_updated_at BEFORE UPDATE ON "live_classes"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
ALTER TABLE "live_classes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "live_classes" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "live_classes_own_workspace" ON "live_classes" FOR ALL TO edu_app
  USING ("workspace_id" = app_current_workspace_id())
  WITH CHECK ("workspace_id" = app_current_workspace_id());--> statement-breakpoint
CREATE POLICY "live_classes_platform_admin" ON "live_classes" FOR ALL TO edu_app
  USING (app_is_platform_admin()) WITH CHECK (app_is_platform_admin());--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "live_classes" TO edu_app;
