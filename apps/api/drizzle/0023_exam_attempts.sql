CREATE TABLE "attempt_answers" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"attempt_id" uuid NOT NULL,
	"question_id" uuid NOT NULL,
	"option_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"answer" boolean,
	"text" text,
	"earned" integer,
	"graded_by_user_id" uuid,
	"graded_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "exam_attempts" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"exam_id" uuid NOT NULL,
	"student_user_id" uuid NOT NULL,
	"number" integer NOT NULL,
	"question_order" uuid[] NOT NULL,
	"option_order" jsonb NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deadline_at" timestamp with time zone,
	"submitted_at" timestamp with time zone,
	"by_timer" boolean DEFAULT false NOT NULL,
	"score" integer,
	"max_score" integer,
	"pending_essays" integer DEFAULT 0 NOT NULL,
	"away_count" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "exam_attempts_scored" CHECK (("exam_attempts"."submitted_at" is null) = ("exam_attempts"."score" is null))
);
--> statement-breakpoint
ALTER TABLE "attempt_answers" ADD CONSTRAINT "attempt_answers_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attempt_answers" ADD CONSTRAINT "attempt_answers_attempt_id_exam_attempts_id_fk" FOREIGN KEY ("attempt_id") REFERENCES "public"."exam_attempts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attempt_answers" ADD CONSTRAINT "attempt_answers_graded_by_user_id_users_id_fk" FOREIGN KEY ("graded_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "exam_attempts" ADD CONSTRAINT "exam_attempts_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "exam_attempts" ADD CONSTRAINT "exam_attempts_exam_id_exams_lesson_id_fk" FOREIGN KEY ("exam_id") REFERENCES "public"."exams"("lesson_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "exam_attempts" ADD CONSTRAINT "exam_attempts_student_user_id_users_id_fk" FOREIGN KEY ("student_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "attempt_answers_attempt_id_question_id_index" ON "attempt_answers" USING btree ("attempt_id","question_id");--> statement-breakpoint
CREATE INDEX "attempt_answers_workspace_id_index" ON "attempt_answers" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "attempt_answers_graded_by_user_id_index" ON "attempt_answers" USING btree ("graded_by_user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "exam_attempts_one_open" ON "exam_attempts" USING btree ("exam_id","student_user_id") WHERE "exam_attempts"."submitted_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "exam_attempts_exam_id_student_user_id_number_index" ON "exam_attempts" USING btree ("exam_id","student_user_id","number");--> statement-breakpoint
CREATE INDEX "exam_attempts_student_user_id_index" ON "exam_attempts" USING btree ("student_user_id");--> statement-breakpoint
CREATE INDEX "exam_attempts_workspace_id_index" ON "exam_attempts" USING btree ("workspace_id");--> statement-breakpoint

-- Hand-written (section 8.5): triggers, row-level security and grants. A student acts in the
-- teacher's workspace scope (like watching); the service reads only the student's own attempts.
-- The own-user policy lets "My results" (M3.3) read a student's attempts across teachers.
CREATE TRIGGER exam_attempts_set_updated_at BEFORE UPDATE ON "exam_attempts"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
CREATE TRIGGER attempt_answers_set_updated_at BEFORE UPDATE ON "attempt_answers"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
ALTER TABLE "exam_attempts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "exam_attempts" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "exam_attempts_own_workspace" ON "exam_attempts" FOR ALL TO edu_app
  USING ("workspace_id" = app_current_workspace_id())
  WITH CHECK ("workspace_id" = app_current_workspace_id());--> statement-breakpoint
CREATE POLICY "exam_attempts_own_user" ON "exam_attempts" FOR SELECT TO edu_app
  USING ("student_user_id" = app_current_user_id());--> statement-breakpoint
CREATE POLICY "exam_attempts_platform_admin" ON "exam_attempts" FOR ALL TO edu_app
  USING (app_is_platform_admin()) WITH CHECK (app_is_platform_admin());--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "exam_attempts" TO edu_app;--> statement-breakpoint
ALTER TABLE "attempt_answers" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "attempt_answers" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "attempt_answers_own_workspace" ON "attempt_answers" FOR ALL TO edu_app
  USING ("workspace_id" = app_current_workspace_id())
  WITH CHECK ("workspace_id" = app_current_workspace_id());--> statement-breakpoint
CREATE POLICY "attempt_answers_platform_admin" ON "attempt_answers" FOR ALL TO edu_app
  USING (app_is_platform_admin()) WITH CHECK (app_is_platform_admin());--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "attempt_answers" TO edu_app;
