CREATE TABLE "extra_attempts" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"exam_id" uuid NOT NULL,
	"student_user_id" uuid NOT NULL,
	"attempts" integer NOT NULL,
	"closes_at" timestamp with time zone,
	"reason" text NOT NULL,
	"granted_by_user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "extra_attempts_count" CHECK ("extra_attempts"."attempts" between 1 and 5),
	CONSTRAINT "extra_attempts_reason" CHECK (char_length("extra_attempts"."reason") between 1 and 300)
);
--> statement-breakpoint
CREATE TABLE "student_notes" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"student_user_id" uuid NOT NULL,
	"author_user_id" uuid NOT NULL,
	"body" text NOT NULL,
	"pinned" boolean DEFAULT false NOT NULL,
	"edited_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "student_notes_body" CHECK (char_length("student_notes"."body") between 1 and 2000)
);
--> statement-breakpoint
ALTER TABLE "extra_attempts" ADD CONSTRAINT "extra_attempts_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "extra_attempts" ADD CONSTRAINT "extra_attempts_exam_id_exams_lesson_id_fk" FOREIGN KEY ("exam_id") REFERENCES "public"."exams"("lesson_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "extra_attempts" ADD CONSTRAINT "extra_attempts_student_user_id_users_id_fk" FOREIGN KEY ("student_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "extra_attempts" ADD CONSTRAINT "extra_attempts_granted_by_user_id_users_id_fk" FOREIGN KEY ("granted_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "student_notes" ADD CONSTRAINT "student_notes_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "student_notes" ADD CONSTRAINT "student_notes_student_user_id_users_id_fk" FOREIGN KEY ("student_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "student_notes" ADD CONSTRAINT "student_notes_author_user_id_users_id_fk" FOREIGN KEY ("author_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "extra_attempts_exam_id_student_user_id_index" ON "extra_attempts" USING btree ("exam_id","student_user_id");--> statement-breakpoint
CREATE INDEX "extra_attempts_workspace_id_student_user_id_index" ON "extra_attempts" USING btree ("workspace_id","student_user_id");--> statement-breakpoint
CREATE INDEX "extra_attempts_student_user_id_index" ON "extra_attempts" USING btree ("student_user_id");--> statement-breakpoint
CREATE INDEX "extra_attempts_granted_by_user_id_index" ON "extra_attempts" USING btree ("granted_by_user_id");--> statement-breakpoint
CREATE INDEX "student_notes_workspace_id_student_user_id_created_at_index" ON "student_notes" USING btree ("workspace_id","student_user_id","created_at");--> statement-breakpoint
CREATE INDEX "student_notes_student_user_id_index" ON "student_notes" USING btree ("student_user_id");--> statement-breakpoint
CREATE INDEX "student_notes_author_user_id_index" ON "student_notes" USING btree ("author_user_id");--> statement-breakpoint
-- The student reads their own extra attempts when they open the exam; the team writes them.
ALTER TABLE "extra_attempts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "extra_attempts" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "extra_attempts_own_workspace" ON "extra_attempts" FOR ALL TO edu_app
  USING ("workspace_id" = app_current_workspace_id())
  WITH CHECK ("workspace_id" = app_current_workspace_id());--> statement-breakpoint
CREATE POLICY "extra_attempts_own_user" ON "extra_attempts" FOR SELECT TO edu_app
  USING ("student_user_id" = app_current_user_id());--> statement-breakpoint
CREATE POLICY "extra_attempts_platform_admin" ON "extra_attempts" FOR ALL TO edu_app
  USING (app_is_platform_admin()) WITH CHECK (app_is_platform_admin());--> statement-breakpoint
GRANT SELECT, INSERT ON "extra_attempts" TO edu_app;--> statement-breakpoint
CREATE TRIGGER student_notes_set_updated_at BEFORE UPDATE ON "student_notes"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
-- Private notes never reach the student they are about, even in the teacher's scope.
ALTER TABLE "student_notes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "student_notes" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "student_notes_own_workspace" ON "student_notes" FOR ALL TO edu_app
  USING ("workspace_id" = app_current_workspace_id()
    AND "student_user_id" IS DISTINCT FROM app_current_user_id())
  WITH CHECK ("workspace_id" = app_current_workspace_id()
    AND "student_user_id" IS DISTINCT FROM app_current_user_id());--> statement-breakpoint
CREATE POLICY "student_notes_platform_admin" ON "student_notes" FOR ALL TO edu_app
  USING (app_is_platform_admin()) WITH CHECK (app_is_platform_admin());--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "student_notes" TO edu_app;--> statement-breakpoint
-- The preset "Student affairs" role gives extra attempts (D94), where it keeps its preset name.
UPDATE "workspace_roles" SET "permissions" = array_append("permissions", 'assessment.attempt.grant')
  WHERE "preset_key" = 'STUDENT_AFFAIRS' AND "name" = 'Student affairs'
    AND NOT ('assessment.attempt.grant' = ANY ("permissions"));
