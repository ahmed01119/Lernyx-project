ALTER TYPE "public"."ai_feature" ADD VALUE 'SUMMARY';--> statement-breakpoint
CREATE TABLE "student_summaries" (
	"workspace_id" uuid NOT NULL,
	"student_user_id" uuid NOT NULL,
	"course_id" uuid NOT NULL,
	"words" jsonb NOT NULL,
	"facts_key" text NOT NULL,
	"by_user_id" uuid NOT NULL,
	"written_at" timestamp with time zone NOT NULL,
	CONSTRAINT "student_summaries_student_user_id_course_id_pk" PRIMARY KEY("student_user_id","course_id")
);
--> statement-breakpoint
DROP INDEX "ai_usage_one_open";--> statement-breakpoint
ALTER TABLE "ai_settings" ALTER COLUMN "faq_drafts" SET DEFAULT false;--> statement-breakpoint
ALTER TABLE "ai_usage" ALTER COLUMN "ticket_ids" SET DEFAULT '{}'::uuid[];--> statement-breakpoint
ALTER TABLE "ai_settings" ADD COLUMN "student_summaries" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "ai_usage" ADD COLUMN "subject" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "student_summaries" ADD CONSTRAINT "student_summaries_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "student_summaries" ADD CONSTRAINT "student_summaries_student_user_id_users_id_fk" FOREIGN KEY ("student_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "student_summaries" ADD CONSTRAINT "student_summaries_course_id_courses_id_fk" FOREIGN KEY ("course_id") REFERENCES "public"."courses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "student_summaries" ADD CONSTRAINT "student_summaries_by_user_id_users_id_fk" FOREIGN KEY ("by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "student_summaries_workspace_id_index" ON "student_summaries" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "student_summaries_course_id_index" ON "student_summaries" USING btree ("course_id");--> statement-breakpoint
CREATE INDEX "student_summaries_by_user_id_index" ON "student_summaries" USING btree ("by_user_id");--> statement-breakpoint
CREATE INDEX "student_summaries_written_at_index" ON "student_summaries" USING btree ("written_at");--> statement-breakpoint
CREATE UNIQUE INDEX "ai_usage_one_open" ON "ai_usage" USING btree ("workspace_id","feature","subject") WHERE "ai_usage"."state" in ('SENDING', 'SENT');--> statement-breakpoint

-- Hand-written (section 8.5): row-level security and grants. Hidden from the student it is about,
-- like the team's notes. The new 'SUMMARY' value is not used here: it cannot be before the commit.
ALTER TABLE "student_summaries" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "student_summaries" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "student_summaries_own_workspace" ON "student_summaries" FOR ALL TO edu_app
  USING ("workspace_id" = app_current_workspace_id()
    AND "student_user_id" IS DISTINCT FROM app_current_user_id())
  WITH CHECK ("workspace_id" = app_current_workspace_id()
    AND "student_user_id" IS DISTINCT FROM app_current_user_id());--> statement-breakpoint
CREATE POLICY "student_summaries_platform_admin" ON "student_summaries" FOR ALL TO edu_app
  USING (app_is_platform_admin()) WITH CHECK (app_is_platform_admin());--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "student_summaries" TO edu_app;
