CREATE TYPE "public"."course_kind" AS ENUM('REGULAR', 'REVISION');--> statement-breakpoint
CREATE TYPE "public"."course_status" AS ENUM('DRAFT', 'PUBLISHED', 'ARCHIVED');--> statement-breakpoint
CREATE TABLE "course_units" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"course_id" uuid NOT NULL,
	"title" text NOT NULL,
	"position" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "courses" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"kind" "course_kind" DEFAULT 'REGULAR' NOT NULL,
	"status" "course_status" DEFAULT 'DRAFT' NOT NULL,
	"title" text NOT NULL,
	"description" text,
	"grade_level_id" uuid NOT NULL,
	"subject_id" uuid NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_by_user_id" uuid NOT NULL,
	"deleted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "lessons" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"course_id" uuid NOT NULL,
	"unit_id" uuid NOT NULL,
	"title" text NOT NULL,
	"description" text,
	"position" integer NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "course_units" ADD CONSTRAINT "course_units_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "course_units" ADD CONSTRAINT "course_units_course_id_courses_id_fk" FOREIGN KEY ("course_id") REFERENCES "public"."courses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "courses" ADD CONSTRAINT "courses_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "courses" ADD CONSTRAINT "courses_grade_level_id_grade_levels_id_fk" FOREIGN KEY ("grade_level_id") REFERENCES "public"."grade_levels"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "courses" ADD CONSTRAINT "courses_subject_id_subjects_id_fk" FOREIGN KEY ("subject_id") REFERENCES "public"."subjects"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "courses" ADD CONSTRAINT "courses_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lessons" ADD CONSTRAINT "lessons_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lessons" ADD CONSTRAINT "lessons_course_id_courses_id_fk" FOREIGN KEY ("course_id") REFERENCES "public"."courses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lessons" ADD CONSTRAINT "lessons_unit_id_course_units_id_fk" FOREIGN KEY ("unit_id") REFERENCES "public"."course_units"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "course_units_course_id_position_index" ON "course_units" USING btree ("course_id","position");--> statement-breakpoint
CREATE INDEX "course_units_workspace_id_index" ON "course_units" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "courses_by_workspace" ON "courses" USING btree ("workspace_id","id" DESC NULLS LAST) WHERE "courses"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "courses_grade_level_id_index" ON "courses" USING btree ("grade_level_id");--> statement-breakpoint
CREATE INDEX "courses_subject_id_index" ON "courses" USING btree ("subject_id");--> statement-breakpoint
CREATE INDEX "courses_created_by_user_id_index" ON "courses" USING btree ("created_by_user_id");--> statement-breakpoint
CREATE INDEX "lessons_unit_id_position_index" ON "lessons" USING btree ("unit_id","position");--> statement-breakpoint
CREATE INDEX "lessons_course_id_index" ON "lessons" USING btree ("course_id");--> statement-breakpoint
CREATE INDEX "lessons_workspace_id_index" ON "lessons" USING btree ("workspace_id");--> statement-breakpoint

-- Hand-written below (section 8.5): triggers, row-level security, privileges.
CREATE TRIGGER courses_set_updated_at BEFORE UPDATE ON "courses"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
CREATE TRIGGER course_units_set_updated_at BEFORE UPDATE ON "course_units"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
CREATE TRIGGER lessons_set_updated_at BEFORE UPDATE ON "lessons"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint

ALTER TABLE "courses" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "courses" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "course_units" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "course_units" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "lessons" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "lessons" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

-- Staff work inside their workspace. Students and public pages get their own policies when
-- publishing and watching arrive (M1.3–M1.5).
CREATE POLICY "courses_own_workspace" ON "courses" FOR ALL TO edu_app
  USING ("workspace_id" = app_current_workspace_id())
  WITH CHECK ("workspace_id" = app_current_workspace_id());--> statement-breakpoint
CREATE POLICY "course_units_own_workspace" ON "course_units" FOR ALL TO edu_app
  USING ("workspace_id" = app_current_workspace_id())
  WITH CHECK ("workspace_id" = app_current_workspace_id());--> statement-breakpoint
CREATE POLICY "lessons_own_workspace" ON "lessons" FOR ALL TO edu_app
  USING ("workspace_id" = app_current_workspace_id())
  WITH CHECK ("workspace_id" = app_current_workspace_id());--> statement-breakpoint

CREATE POLICY "courses_platform_admin" ON "courses" FOR ALL TO edu_app
  USING (app_is_platform_admin()) WITH CHECK (app_is_platform_admin());--> statement-breakpoint
CREATE POLICY "course_units_platform_admin" ON "course_units" FOR ALL TO edu_app
  USING (app_is_platform_admin()) WITH CHECK (app_is_platform_admin());--> statement-breakpoint
CREATE POLICY "lessons_platform_admin" ON "lessons" FOR ALL TO edu_app
  USING (app_is_platform_admin()) WITH CHECK (app_is_platform_admin());--> statement-breakpoint

-- Courses are removed softly (deleted_at); units and lessons are deleted with their course's outline.
GRANT SELECT, INSERT, UPDATE ON "courses" TO edu_app;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "course_units", "lessons" TO edu_app;
