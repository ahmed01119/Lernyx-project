CREATE TYPE "public"."lesson_kind" AS ENUM('LESSON', 'EXAM');--> statement-breakpoint
CREATE TYPE "public"."answer_reveal" AS ENUM('AFTER_CLOSE', 'AFTER_SUBMIT', 'NEVER');--> statement-breakpoint
CREATE TYPE "public"."question_kind" AS ENUM('SINGLE', 'MULTIPLE', 'TRUE_FALSE', 'ESSAY');--> statement-breakpoint
CREATE TABLE "exam_questions" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"exam_id" uuid NOT NULL,
	"question_id" uuid NOT NULL,
	"points" integer NOT NULL,
	"position" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "exam_questions_points" CHECK ("exam_questions"."points" between 1 and 100)
);
--> statement-breakpoint
CREATE TABLE "exams" (
	"lesson_id" uuid PRIMARY KEY NOT NULL,
	"workspace_id" uuid NOT NULL,
	"duration_minutes" integer,
	"opens_at" timestamp with time zone,
	"closes_at" timestamp with time zone,
	"max_attempts" integer DEFAULT 1 NOT NULL,
	"shuffle_questions" boolean DEFAULT false NOT NULL,
	"shuffle_options" boolean DEFAULT false NOT NULL,
	"reveal" "answer_reveal" DEFAULT 'AFTER_CLOSE' NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "exams_duration" CHECK ("exams"."duration_minutes" between 1 and 300),
	CONSTRAINT "exams_attempts" CHECK ("exams"."max_attempts" between 1 and 10),
	CONSTRAINT "exams_window" CHECK ("exams"."closes_at" > "exams"."opens_at")
);
--> statement-breakpoint
CREATE TABLE "question_options" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"question_id" uuid NOT NULL,
	"body" text NOT NULL,
	"is_correct" boolean NOT NULL,
	"position" integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE "questions" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"kind" "question_kind" NOT NULL,
	"body" text NOT NULL,
	"image_ref" text,
	"explanation" text,
	"answer" boolean,
	"created_by_user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "questions_answer" CHECK (("questions"."kind" = 'TRUE_FALSE') = ("questions"."answer" is not null))
);
--> statement-breakpoint
ALTER TABLE "lessons" ADD COLUMN "kind" "lesson_kind" DEFAULT 'LESSON' NOT NULL;--> statement-breakpoint
ALTER TABLE "exam_questions" ADD CONSTRAINT "exam_questions_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "exam_questions" ADD CONSTRAINT "exam_questions_exam_id_exams_lesson_id_fk" FOREIGN KEY ("exam_id") REFERENCES "public"."exams"("lesson_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "exam_questions" ADD CONSTRAINT "exam_questions_question_id_questions_id_fk" FOREIGN KEY ("question_id") REFERENCES "public"."questions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "exams" ADD CONSTRAINT "exams_lesson_id_lessons_id_fk" FOREIGN KEY ("lesson_id") REFERENCES "public"."lessons"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "exams" ADD CONSTRAINT "exams_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "question_options" ADD CONSTRAINT "question_options_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "question_options" ADD CONSTRAINT "question_options_question_id_questions_id_fk" FOREIGN KEY ("question_id") REFERENCES "public"."questions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "questions" ADD CONSTRAINT "questions_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "questions" ADD CONSTRAINT "questions_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "exam_questions_exam_id_question_id_index" ON "exam_questions" USING btree ("exam_id","question_id");--> statement-breakpoint
CREATE INDEX "exam_questions_exam_id_position_index" ON "exam_questions" USING btree ("exam_id","position");--> statement-breakpoint
CREATE INDEX "exam_questions_question_id_index" ON "exam_questions" USING btree ("question_id");--> statement-breakpoint
CREATE INDEX "exam_questions_workspace_id_index" ON "exam_questions" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "exams_workspace_id_index" ON "exams" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "question_options_question_id_position_index" ON "question_options" USING btree ("question_id","position");--> statement-breakpoint
CREATE INDEX "question_options_workspace_id_index" ON "question_options" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "questions_workspace_id_index" ON "questions" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "questions_created_by_user_id_index" ON "questions" USING btree ("created_by_user_id");--> statement-breakpoint

-- Hand-written (section 8.5): triggers, row-level security and grants.
CREATE TRIGGER exams_set_updated_at BEFORE UPDATE ON "exams"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
CREATE TRIGGER questions_set_updated_at BEFORE UPDATE ON "questions"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
ALTER TABLE "exams" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "exams" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "exams_own_workspace" ON "exams" FOR ALL TO edu_app
  USING ("workspace_id" = app_current_workspace_id())
  WITH CHECK ("workspace_id" = app_current_workspace_id());--> statement-breakpoint
CREATE POLICY "exams_platform_admin" ON "exams" FOR ALL TO edu_app
  USING (app_is_platform_admin()) WITH CHECK (app_is_platform_admin());--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "exams" TO edu_app;--> statement-breakpoint
ALTER TABLE "questions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "questions" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "questions_own_workspace" ON "questions" FOR ALL TO edu_app
  USING ("workspace_id" = app_current_workspace_id())
  WITH CHECK ("workspace_id" = app_current_workspace_id());--> statement-breakpoint
CREATE POLICY "questions_platform_admin" ON "questions" FOR ALL TO edu_app
  USING (app_is_platform_admin()) WITH CHECK (app_is_platform_admin());--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "questions" TO edu_app;--> statement-breakpoint
ALTER TABLE "question_options" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "question_options" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "question_options_own_workspace" ON "question_options" FOR ALL TO edu_app
  USING ("workspace_id" = app_current_workspace_id())
  WITH CHECK ("workspace_id" = app_current_workspace_id());--> statement-breakpoint
CREATE POLICY "question_options_platform_admin" ON "question_options" FOR ALL TO edu_app
  USING (app_is_platform_admin()) WITH CHECK (app_is_platform_admin());--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "question_options" TO edu_app;--> statement-breakpoint
ALTER TABLE "exam_questions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "exam_questions" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "exam_questions_own_workspace" ON "exam_questions" FOR ALL TO edu_app
  USING ("workspace_id" = app_current_workspace_id())
  WITH CHECK ("workspace_id" = app_current_workspace_id());--> statement-breakpoint
CREATE POLICY "exam_questions_platform_admin" ON "exam_questions" FOR ALL TO edu_app
  USING (app_is_platform_admin()) WITH CHECK (app_is_platform_admin());--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "exam_questions" TO edu_app;
