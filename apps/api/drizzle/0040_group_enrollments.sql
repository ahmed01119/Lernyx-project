CREATE TYPE "public"."enrollment_status" AS ENUM('ACTIVE', 'ENDED');--> statement-breakpoint
CREATE TABLE "center_students" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"full_name" text NOT NULL,
	"phone" text NOT NULL,
	"user_id" uuid,
	"created_by_user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "center_students_id_workspace" UNIQUE("id","workspace_id"),
	CONSTRAINT "center_students_name" CHECK (char_length("center_students"."full_name") between 2 and 80)
);
--> statement-breakpoint
CREATE TABLE "group_enrollments" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"group_id" uuid NOT NULL,
	"student_id" uuid NOT NULL,
	"status" "enrollment_status" DEFAULT 'ACTIVE' NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ended_at" timestamp with time zone,
	"created_by_user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "group_enrollments_end" CHECK (("group_enrollments"."status" = 'ENDED') = ("group_enrollments"."ended_at" is not null))
);
--> statement-breakpoint
ALTER TABLE "center_students" ADD CONSTRAINT "center_students_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "center_students" ADD CONSTRAINT "center_students_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "center_students" ADD CONSTRAINT "center_students_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_enrollments" ADD CONSTRAINT "group_enrollments_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_enrollments" ADD CONSTRAINT "group_enrollments_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_enrollments" ADD CONSTRAINT "group_enrollments_group_fk" FOREIGN KEY ("group_id","workspace_id") REFERENCES "public"."study_groups"("id","workspace_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_enrollments" ADD CONSTRAINT "group_enrollments_student_fk" FOREIGN KEY ("student_id","workspace_id") REFERENCES "public"."center_students"("id","workspace_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "center_students_phone_unique" ON "center_students" USING btree ("workspace_id","phone");--> statement-breakpoint
CREATE INDEX "center_students_by_phone" ON "center_students" USING btree ("phone") WHERE "center_students"."user_id" is null;--> statement-breakpoint
CREATE INDEX "center_students_by_user" ON "center_students" USING btree ("user_id") WHERE "center_students"."user_id" is not null;--> statement-breakpoint
CREATE INDEX "center_students_created_by_user_id_index" ON "center_students" USING btree ("created_by_user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "group_enrollments_one_active" ON "group_enrollments" USING btree ("group_id","student_id") WHERE "group_enrollments"."status" = 'ACTIVE';--> statement-breakpoint
CREATE INDEX "group_enrollments_group_id_workspace_id_status_index" ON "group_enrollments" USING btree ("group_id","workspace_id","status");--> statement-breakpoint
CREATE INDEX "group_enrollments_student_id_workspace_id_index" ON "group_enrollments" USING btree ("student_id","workspace_id");--> statement-breakpoint
CREATE INDEX "group_enrollments_workspace_id_status_index" ON "group_enrollments" USING btree ("workspace_id","status");--> statement-breakpoint
CREATE INDEX "group_enrollments_created_by_user_id_index" ON "group_enrollments" USING btree ("created_by_user_id");--> statement-breakpoint
-- Hand-written below: phone helper, updated_at triggers, row-level security, privileges.

-- Verified phone of the signed-in user, set by the API only when a student claims the center
-- records made for that phone before they had an account (M5.5a, D103).
CREATE FUNCTION app_current_user_phone() RETURNS text
  LANGUAGE sql STABLE
  AS $$ SELECT nullif(current_setting('app.user_phone', true), '') $$;--> statement-breakpoint

CREATE TRIGGER center_students_set_updated_at BEFORE UPDATE ON "center_students"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
ALTER TABLE "center_students" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "center_students" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "center_students_own_workspace" ON "center_students" FOR ALL TO edu_app
  USING ("workspace_id" = app_current_workspace_id())
  WITH CHECK ("workspace_id" = app_current_workspace_id());--> statement-breakpoint
CREATE POLICY "center_students_platform_admin" ON "center_students" FOR ALL TO edu_app
  USING (app_is_platform_admin()) WITH CHECK (app_is_platform_admin());--> statement-breakpoint
-- Outside a workspace only: the student's own records, across centers ("my groups").
CREATE POLICY "center_students_own_user" ON "center_students" FOR SELECT TO edu_app
  USING ("user_id" = app_current_user_id() AND app_current_workspace_id() IS NULL);--> statement-breakpoint
-- Outside a workspace only: records made for the student's verified phone, not yet claimed; the
-- claim may only put the student's own account on them.
CREATE POLICY "center_students_claim_phone" ON "center_students" FOR ALL TO edu_app
  USING ("user_id" IS NULL AND "phone" = app_current_user_phone() AND app_current_workspace_id() IS NULL)
  WITH CHECK ("user_id" = app_current_user_id() AND "phone" = app_current_user_phone());--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "center_students" TO edu_app;--> statement-breakpoint

CREATE TRIGGER group_enrollments_set_updated_at BEFORE UPDATE ON "group_enrollments"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
ALTER TABLE "group_enrollments" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "group_enrollments" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "group_enrollments_own_workspace" ON "group_enrollments" FOR ALL TO edu_app
  USING ("workspace_id" = app_current_workspace_id())
  WITH CHECK ("workspace_id" = app_current_workspace_id());--> statement-breakpoint
CREATE POLICY "group_enrollments_platform_admin" ON "group_enrollments" FOR ALL TO edu_app
  USING (app_is_platform_admin()) WITH CHECK (app_is_platform_admin());--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "group_enrollments" TO edu_app;
