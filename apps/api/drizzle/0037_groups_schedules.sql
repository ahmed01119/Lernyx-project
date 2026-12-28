-- Groups and weekly timetables of centers (M5.3, D98).
CREATE EXTENSION IF NOT EXISTS btree_gist;--> statement-breakpoint
ALTER TABLE "rooms" ADD CONSTRAINT "rooms_id_workspace" UNIQUE("id","workspace_id");--> statement-breakpoint
CREATE TYPE "public"."group_mode" AS ENUM('IN_PERSON', 'ONLINE', 'BOTH');--> statement-breakpoint
CREATE TYPE "public"."group_payment" AS ENUM('MONTHLY', 'PER_SESSION', 'FREE_WITH_COURSE');--> statement-breakpoint
CREATE TABLE "group_sessions" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"group_id" uuid NOT NULL,
	"slot_id" uuid,
	"teacher_user_id" uuid NOT NULL,
	"room_id" uuid,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "group_sessions_time" CHECK ("group_sessions"."ends_at" > "group_sessions"."starts_at")
);
--> statement-breakpoint
CREATE TABLE "group_slots" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"group_id" uuid NOT NULL,
	"weekday" smallint NOT NULL,
	"start_minute" smallint NOT NULL,
	"duration_minutes" smallint NOT NULL,
	"room_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "group_slots_weekday" CHECK ("group_slots"."weekday" between 0 and 6),
	CONSTRAINT "group_slots_time" CHECK ("group_slots"."start_minute" >= 0 and "group_slots"."duration_minutes" between 30 and 300
        and "group_slots"."start_minute" + "group_slots"."duration_minutes" <= 1440)
);
--> statement-breakpoint
CREATE TABLE "study_groups" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"name" text NOT NULL,
	"teacher_user_id" uuid NOT NULL,
	"subject_id" uuid NOT NULL,
	"grade_level_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"room_id" uuid,
	"capacity" integer NOT NULL,
	"mode" "group_mode" NOT NULL,
	"payment_type" "group_payment" NOT NULL,
	"price_piasters" integer,
	"course_id" uuid,
	"academic_year_id" uuid NOT NULL,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "study_groups_id_workspace" UNIQUE("id","workspace_id"),
	CONSTRAINT "study_groups_name" CHECK (char_length("study_groups"."name") between 2 and 80),
	CONSTRAINT "study_groups_capacity" CHECK ("study_groups"."capacity" between 1 and 500),
	CONSTRAINT "study_groups_payment" CHECK (("study_groups"."payment_type" = 'FREE_WITH_COURSE') = ("study_groups"."course_id" is not null)
        and ("study_groups"."payment_type" = 'FREE_WITH_COURSE') = ("study_groups"."price_piasters" is null)),
	CONSTRAINT "study_groups_room" CHECK (("study_groups"."mode" = 'ONLINE') = ("study_groups"."room_id" is null))
);
--> statement-breakpoint
ALTER TABLE "group_sessions" ADD CONSTRAINT "group_sessions_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_sessions" ADD CONSTRAINT "group_sessions_slot_id_group_slots_id_fk" FOREIGN KEY ("slot_id") REFERENCES "public"."group_slots"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_sessions" ADD CONSTRAINT "group_sessions_teacher_user_id_users_id_fk" FOREIGN KEY ("teacher_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_sessions" ADD CONSTRAINT "group_sessions_group_fk" FOREIGN KEY ("group_id","workspace_id") REFERENCES "public"."study_groups"("id","workspace_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_sessions" ADD CONSTRAINT "group_sessions_room_fk" FOREIGN KEY ("room_id","workspace_id") REFERENCES "public"."rooms"("id","workspace_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_slots" ADD CONSTRAINT "group_slots_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_slots" ADD CONSTRAINT "group_slots_group_fk" FOREIGN KEY ("group_id","workspace_id") REFERENCES "public"."study_groups"("id","workspace_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_slots" ADD CONSTRAINT "group_slots_room_fk" FOREIGN KEY ("room_id","workspace_id") REFERENCES "public"."rooms"("id","workspace_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "study_groups" ADD CONSTRAINT "study_groups_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "study_groups" ADD CONSTRAINT "study_groups_teacher_user_id_users_id_fk" FOREIGN KEY ("teacher_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "study_groups" ADD CONSTRAINT "study_groups_subject_id_subjects_id_fk" FOREIGN KEY ("subject_id") REFERENCES "public"."subjects"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "study_groups" ADD CONSTRAINT "study_groups_grade_level_id_grade_levels_id_fk" FOREIGN KEY ("grade_level_id") REFERENCES "public"."grade_levels"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "study_groups" ADD CONSTRAINT "study_groups_course_id_courses_id_fk" FOREIGN KEY ("course_id") REFERENCES "public"."courses"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "study_groups" ADD CONSTRAINT "study_groups_academic_year_id_academic_years_id_fk" FOREIGN KEY ("academic_year_id") REFERENCES "public"."academic_years"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "study_groups" ADD CONSTRAINT "study_groups_branch_fk" FOREIGN KEY ("branch_id","workspace_id") REFERENCES "public"."branches"("id","workspace_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "study_groups" ADD CONSTRAINT "study_groups_room_fk" FOREIGN KEY ("room_id","workspace_id") REFERENCES "public"."rooms"("id","workspace_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "group_sessions_group_id_starts_at_index" ON "group_sessions" USING btree ("group_id","starts_at");--> statement-breakpoint
CREATE INDEX "group_sessions_workspace_id_starts_at_index" ON "group_sessions" USING btree ("workspace_id","starts_at");--> statement-breakpoint
CREATE INDEX "group_slots_group_id_workspace_id_index" ON "group_slots" USING btree ("group_id","workspace_id");--> statement-breakpoint
CREATE INDEX "group_slots_workspace_id_index" ON "group_slots" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "study_groups_workspace_id_branch_id_index" ON "study_groups" USING btree ("workspace_id","branch_id");--> statement-breakpoint
CREATE INDEX "study_groups_workspace_id_teacher_user_id_index" ON "study_groups" USING btree ("workspace_id","teacher_user_id");--> statement-breakpoint--> statement-breakpoint

-- A room or a teacher cannot be in two sessions at once (D98): refused by the database itself, so
-- two saves at the same moment cannot both pass. Teachers are checked within one center.
ALTER TABLE "group_sessions" ADD CONSTRAINT "group_sessions_room_free"
  EXCLUDE USING gist ("room_id" WITH =, tstzrange("starts_at", "ends_at") WITH &&)
  WHERE ("room_id" IS NOT NULL);--> statement-breakpoint
ALTER TABLE "group_sessions" ADD CONSTRAINT "group_sessions_teacher_free"
  EXCLUDE USING gist ("workspace_id" WITH =, "teacher_user_id" WITH =, tstzrange("starts_at", "ends_at") WITH &&);--> statement-breakpoint
CREATE TRIGGER study_groups_set_updated_at BEFORE UPDATE ON "study_groups"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
ALTER TABLE "study_groups" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "study_groups" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "study_groups_own_workspace" ON "study_groups" FOR ALL TO edu_app
  USING ("workspace_id" = app_current_workspace_id())
  WITH CHECK ("workspace_id" = app_current_workspace_id());--> statement-breakpoint
CREATE POLICY "study_groups_platform_admin" ON "study_groups" FOR ALL TO edu_app
  USING (app_is_platform_admin()) WITH CHECK (app_is_platform_admin());--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "study_groups" TO edu_app;--> statement-breakpoint
CREATE TRIGGER group_slots_set_updated_at BEFORE UPDATE ON "group_slots"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
ALTER TABLE "group_slots" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "group_slots" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "group_slots_own_workspace" ON "group_slots" FOR ALL TO edu_app
  USING ("workspace_id" = app_current_workspace_id())
  WITH CHECK ("workspace_id" = app_current_workspace_id());--> statement-breakpoint
CREATE POLICY "group_slots_platform_admin" ON "group_slots" FOR ALL TO edu_app
  USING (app_is_platform_admin()) WITH CHECK (app_is_platform_admin());--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "group_slots" TO edu_app;--> statement-breakpoint
CREATE TRIGGER group_sessions_set_updated_at BEFORE UPDATE ON "group_sessions"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
ALTER TABLE "group_sessions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "group_sessions" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "group_sessions_own_workspace" ON "group_sessions" FOR ALL TO edu_app
  USING ("workspace_id" = app_current_workspace_id())
  WITH CHECK ("workspace_id" = app_current_workspace_id());--> statement-breakpoint
CREATE POLICY "group_sessions_platform_admin" ON "group_sessions" FOR ALL TO edu_app
  USING (app_is_platform_admin()) WITH CHECK (app_is_platform_admin());--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "group_sessions" TO edu_app;--> statement-breakpoint

-- Reception arranges groups and timetables (D98); existing centers' preset gets both, unless the
-- center already edited the role.
UPDATE "workspace_roles"
  SET "permissions" = "permissions" || ARRAY['centers.group.manage', 'centers.schedule.manage']::text[]
  WHERE "preset_key" = 'RECEPTION'
    AND NOT ("permissions" @> ARRAY['centers.group.manage']::text[]);
