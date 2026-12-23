CREATE TYPE "public"."assignment_type" AS ENUM('UPLOAD', 'QUESTIONS');--> statement-breakpoint
ALTER TYPE "public"."lesson_kind" ADD VALUE 'ASSIGNMENT';--> statement-breakpoint
CREATE TABLE "assignments" (
	"lesson_id" uuid PRIMARY KEY NOT NULL,
	"workspace_id" uuid NOT NULL,
	"type" "assignment_type" DEFAULT 'UPLOAD' NOT NULL,
	"max_score" integer DEFAULT 10 NOT NULL,
	"due_at" timestamp with time zone,
	"accept_late" boolean DEFAULT true NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "assignments_score" CHECK ("assignments"."max_score" between 1 and 1000)
);
--> statement-breakpoint
CREATE TABLE "hand_in_files" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"hand_in_id" uuid NOT NULL,
	"media_asset_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "hand_ins" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"assignment_id" uuid NOT NULL,
	"student_user_id" uuid NOT NULL,
	"submitted_at" timestamp with time zone NOT NULL,
	"late" boolean NOT NULL,
	"sends" integer DEFAULT 1 NOT NULL,
	"score" integer,
	"note" text,
	"marked_by_user_id" uuid,
	"marked_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "hand_ins_marked" CHECK (("hand_ins"."marked_at" is null) = ("hand_ins"."score" is null))
);
--> statement-breakpoint
ALTER TABLE "assignments" ADD CONSTRAINT "assignments_lesson_id_lessons_id_fk" FOREIGN KEY ("lesson_id") REFERENCES "public"."lessons"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assignments" ADD CONSTRAINT "assignments_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hand_in_files" ADD CONSTRAINT "hand_in_files_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hand_in_files" ADD CONSTRAINT "hand_in_files_hand_in_id_hand_ins_id_fk" FOREIGN KEY ("hand_in_id") REFERENCES "public"."hand_ins"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hand_in_files" ADD CONSTRAINT "hand_in_files_media_asset_id_media_assets_id_fk" FOREIGN KEY ("media_asset_id") REFERENCES "public"."media_assets"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hand_ins" ADD CONSTRAINT "hand_ins_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hand_ins" ADD CONSTRAINT "hand_ins_assignment_id_assignments_lesson_id_fk" FOREIGN KEY ("assignment_id") REFERENCES "public"."assignments"("lesson_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hand_ins" ADD CONSTRAINT "hand_ins_student_user_id_users_id_fk" FOREIGN KEY ("student_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hand_ins" ADD CONSTRAINT "hand_ins_marked_by_user_id_users_id_fk" FOREIGN KEY ("marked_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "assignments_workspace_id_index" ON "assignments" USING btree ("workspace_id");--> statement-breakpoint
CREATE UNIQUE INDEX "hand_in_files_media_asset_id_index" ON "hand_in_files" USING btree ("media_asset_id");--> statement-breakpoint
CREATE INDEX "hand_in_files_hand_in_id_position_index" ON "hand_in_files" USING btree ("hand_in_id","position");--> statement-breakpoint
CREATE INDEX "hand_in_files_workspace_id_index" ON "hand_in_files" USING btree ("workspace_id");--> statement-breakpoint
CREATE UNIQUE INDEX "hand_ins_assignment_id_student_user_id_index" ON "hand_ins" USING btree ("assignment_id","student_user_id");--> statement-breakpoint
CREATE INDEX "hand_ins_waiting" ON "hand_ins" USING btree ("workspace_id","submitted_at") WHERE "hand_ins"."marked_at" is null;--> statement-breakpoint
CREATE INDEX "hand_ins_workspace_id_index" ON "hand_ins" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "hand_ins_student_user_id_index" ON "hand_ins" USING btree ("student_user_id");--> statement-breakpoint
CREATE INDEX "hand_ins_marked_by_user_id_index" ON "hand_ins" USING btree ("marked_by_user_id");--> statement-breakpoint
CREATE TRIGGER assignments_set_updated_at BEFORE UPDATE ON "assignments"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
CREATE TRIGGER hand_ins_set_updated_at BEFORE UPDATE ON "hand_ins"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
ALTER TABLE "assignments" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "assignments" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "assignments_own_workspace" ON "assignments" FOR ALL TO edu_app
  USING ("workspace_id" = app_current_workspace_id())
  WITH CHECK ("workspace_id" = app_current_workspace_id());--> statement-breakpoint
CREATE POLICY "assignments_platform_admin" ON "assignments" FOR ALL TO edu_app
  USING (app_is_platform_admin()) WITH CHECK (app_is_platform_admin());--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "assignments" TO edu_app;--> statement-breakpoint
ALTER TABLE "hand_ins" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "hand_ins" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "hand_ins_own_workspace" ON "hand_ins" FOR ALL TO edu_app
  USING ("workspace_id" = app_current_workspace_id())
  WITH CHECK ("workspace_id" = app_current_workspace_id());--> statement-breakpoint
CREATE POLICY "hand_ins_own_user" ON "hand_ins" FOR SELECT TO edu_app
  USING ("student_user_id" = app_current_user_id());--> statement-breakpoint
CREATE POLICY "hand_ins_platform_admin" ON "hand_ins" FOR ALL TO edu_app
  USING (app_is_platform_admin()) WITH CHECK (app_is_platform_admin());--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "hand_ins" TO edu_app;--> statement-breakpoint
ALTER TABLE "hand_in_files" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "hand_in_files" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "hand_in_files_own_workspace" ON "hand_in_files" FOR ALL TO edu_app
  USING ("workspace_id" = app_current_workspace_id())
  WITH CHECK ("workspace_id" = app_current_workspace_id());--> statement-breakpoint
CREATE POLICY "hand_in_files_platform_admin" ON "hand_in_files" FOR ALL TO edu_app
  USING (app_is_platform_admin()) WITH CHECK (app_is_platform_admin());--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "hand_in_files" TO edu_app;
