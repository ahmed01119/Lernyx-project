ALTER TYPE "public"."ai_feature" ADD VALUE 'QUESTIONS';--> statement-breakpoint
CREATE TABLE "question_drafts" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"created_by_user_id" uuid NOT NULL,
	"grade_level_id" uuid NOT NULL,
	"subject_id" uuid NOT NULL,
	"topic" text,
	"difficulty" "question_difficulty",
	"question" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "bank_questions" ADD COLUMN "from_ai" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "ai_settings" ADD COLUMN "question_drafts" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "question_drafts" ADD CONSTRAINT "question_drafts_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "question_drafts" ADD CONSTRAINT "question_drafts_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "question_drafts" ADD CONSTRAINT "question_drafts_grade_level_id_grade_levels_id_fk" FOREIGN KEY ("grade_level_id") REFERENCES "public"."grade_levels"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "question_drafts" ADD CONSTRAINT "question_drafts_subject_id_subjects_id_fk" FOREIGN KEY ("subject_id") REFERENCES "public"."subjects"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "question_drafts_workspace_id_created_by_user_id_id_index" ON "question_drafts" USING btree ("workspace_id","created_by_user_id","id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "question_drafts_created_by_user_id_index" ON "question_drafts" USING btree ("created_by_user_id");--> statement-breakpoint
CREATE INDEX "question_drafts_grade_level_id_index" ON "question_drafts" USING btree ("grade_level_id");--> statement-breakpoint
CREATE INDEX "question_drafts_subject_id_index" ON "question_drafts" USING btree ("subject_id");--> statement-breakpoint
CREATE INDEX "question_drafts_created_at_index" ON "question_drafts" USING btree ("created_at");--> statement-breakpoint

-- Hand-written (section 8.5): row-level security and grants. A draft is only its member's. The new
-- 'QUESTIONS' value is not used here: it cannot be before the commit.
ALTER TABLE "question_drafts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "question_drafts" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "question_drafts_own" ON "question_drafts" FOR ALL TO edu_app
  USING ("workspace_id" = app_current_workspace_id()
    AND "created_by_user_id" = app_current_user_id())
  WITH CHECK ("workspace_id" = app_current_workspace_id()
    AND "created_by_user_id" = app_current_user_id());--> statement-breakpoint
CREATE POLICY "question_drafts_platform_admin" ON "question_drafts" FOR ALL TO edu_app
  USING (app_is_platform_admin()) WITH CHECK (app_is_platform_admin());--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "question_drafts" TO edu_app;
