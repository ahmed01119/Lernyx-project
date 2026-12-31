CREATE TYPE "public"."assistant_concern" AS ENUM('ABUSE', 'SELF_HARM', 'DANGER', 'SEXUAL');--> statement-breakpoint
CREATE TYPE "public"."assistant_outcome" AS ENUM('ANSWERED', 'OFF_TOPIC', 'TEAM', 'CONCERN');--> statement-breakpoint
CREATE TYPE "public"."assistant_report" AS ENUM('WRONG', 'UNSUITABLE');--> statement-breakpoint
CREATE TABLE "assistant_conversations" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"student_user_id" uuid NOT NULL,
	"course_id" uuid,
	"lesson_id" uuid,
	"course_title" text NOT NULL,
	"lesson_title" text NOT NULL,
	"question_count" integer DEFAULT 0 NOT NULL,
	"concern" "assistant_concern",
	"closed_at" timestamp with time zone,
	"last_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "assistant_conversations_closed" CHECK (("assistant_conversations"."concern" is null) = ("assistant_conversations"."closed_at" is null))
);
--> statement-breakpoint
CREATE TABLE "assistant_questions" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"conversation_id" uuid NOT NULL,
	"student_user_id" uuid NOT NULL,
	"body" text NOT NULL,
	"outcome" "assistant_outcome" NOT NULL,
	"answer" text DEFAULT '' NOT NULL,
	"added" text DEFAULT '' NOT NULL,
	"exam_like" boolean DEFAULT false NOT NULL,
	"reported" "assistant_report",
	"ticket_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "assistant_questions_answered" CHECK (("assistant_questions"."outcome" = 'ANSWERED') = ("assistant_questions"."answer" <> '' or "assistant_questions"."added" <> ''))
);
--> statement-breakpoint
ALTER TABLE "assistant_conversations" ADD CONSTRAINT "assistant_conversations_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assistant_conversations" ADD CONSTRAINT "assistant_conversations_student_user_id_users_id_fk" FOREIGN KEY ("student_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assistant_conversations" ADD CONSTRAINT "assistant_conversations_course_id_courses_id_fk" FOREIGN KEY ("course_id") REFERENCES "public"."courses"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assistant_conversations" ADD CONSTRAINT "assistant_conversations_lesson_id_lessons_id_fk" FOREIGN KEY ("lesson_id") REFERENCES "public"."lessons"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assistant_questions" ADD CONSTRAINT "assistant_questions_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assistant_questions" ADD CONSTRAINT "assistant_questions_conversation_id_assistant_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."assistant_conversations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assistant_questions" ADD CONSTRAINT "assistant_questions_student_user_id_users_id_fk" FOREIGN KEY ("student_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assistant_questions" ADD CONSTRAINT "assistant_questions_ticket_id_tickets_id_fk" FOREIGN KEY ("ticket_id") REFERENCES "public"."tickets"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "assistant_conversations_team" ON "assistant_conversations" USING btree ("workspace_id","last_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "assistant_conversations_concern" ON "assistant_conversations" USING btree ("workspace_id","last_at" DESC NULLS LAST) WHERE "assistant_conversations"."concern" is not null;--> statement-breakpoint
CREATE INDEX "assistant_conversations_student" ON "assistant_conversations" USING btree ("student_user_id","lesson_id","id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "assistant_conversations_course_id_index" ON "assistant_conversations" USING btree ("course_id");--> statement-breakpoint
CREATE INDEX "assistant_conversations_lesson_id_index" ON "assistant_conversations" USING btree ("lesson_id");--> statement-breakpoint
CREATE INDEX "assistant_conversations_created_at_index" ON "assistant_conversations" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "assistant_questions_conversation_id_id_index" ON "assistant_questions" USING btree ("conversation_id","id");--> statement-breakpoint
CREATE INDEX "assistant_questions_day" ON "assistant_questions" USING btree ("student_user_id","created_at");--> statement-breakpoint
CREATE INDEX "assistant_questions_reported" ON "assistant_questions" USING btree ("workspace_id","conversation_id") WHERE "assistant_questions"."reported" is not null;--> statement-breakpoint
CREATE INDEX "assistant_questions_workspace_id_index" ON "assistant_questions" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "assistant_questions_ticket" ON "assistant_questions" USING btree ("ticket_id") WHERE "assistant_questions"."ticket_id" is not null;--> statement-breakpoint

-- Hand-written (section 8.5): triggers, row-level security and grants.
CREATE TRIGGER assistant_conversations_set_updated_at BEFORE UPDATE ON "assistant_conversations"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
CREATE TRIGGER assistant_questions_set_updated_at BEFORE UPDATE ON "assistant_questions"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
ALTER TABLE "assistant_conversations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "assistant_conversations" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "assistant_conversations_own_workspace" ON "assistant_conversations" FOR ALL TO edu_app
  USING ("workspace_id" = app_current_workspace_id())
  WITH CHECK ("workspace_id" = app_current_workspace_id());--> statement-breakpoint
CREATE POLICY "assistant_conversations_platform_admin" ON "assistant_conversations" FOR ALL TO edu_app
  USING (app_is_platform_admin()) WITH CHECK (app_is_platform_admin());--> statement-breakpoint
ALTER TABLE "assistant_questions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "assistant_questions" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "assistant_questions_own_workspace" ON "assistant_questions" FOR ALL TO edu_app
  USING ("workspace_id" = app_current_workspace_id())
  WITH CHECK ("workspace_id" = app_current_workspace_id());--> statement-breakpoint
-- Across teachers, for the day's limit and the count a parent sees.
CREATE POLICY "assistant_questions_own" ON "assistant_questions" FOR SELECT TO edu_app
  USING ("student_user_id" = app_current_user_id());--> statement-breakpoint
CREATE POLICY "assistant_questions_platform_admin" ON "assistant_questions" FOR ALL TO edu_app
  USING (app_is_platform_admin()) WITH CHECK (app_is_platform_admin());--> statement-breakpoint
-- Deleted by the worker, with their questions.
GRANT SELECT, INSERT, UPDATE, DELETE ON "assistant_conversations" TO edu_app;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "assistant_questions" TO edu_app;
