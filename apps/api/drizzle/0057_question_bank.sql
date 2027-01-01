CREATE TYPE "public"."question_difficulty" AS ENUM('EASY', 'MEDIUM', 'HARD');--> statement-breakpoint
CREATE TABLE "bank_questions" (
	"question_id" uuid PRIMARY KEY NOT NULL,
	"workspace_id" uuid NOT NULL,
	"grade_level_id" uuid NOT NULL,
	"subject_id" uuid NOT NULL,
	"topic" text,
	"difficulty" "question_difficulty",
	"points" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bank_questions_points" CHECK ("bank_questions"."points" between 1 and 100)
);
--> statement-breakpoint
ALTER TABLE "questions" ADD COLUMN "bank_question_id" uuid;--> statement-breakpoint
ALTER TABLE "bank_questions" ADD CONSTRAINT "bank_questions_question_id_questions_id_fk" FOREIGN KEY ("question_id") REFERENCES "public"."questions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_questions" ADD CONSTRAINT "bank_questions_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_questions" ADD CONSTRAINT "bank_questions_grade_level_id_grade_levels_id_fk" FOREIGN KEY ("grade_level_id") REFERENCES "public"."grade_levels"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_questions" ADD CONSTRAINT "bank_questions_subject_id_subjects_id_fk" FOREIGN KEY ("subject_id") REFERENCES "public"."subjects"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "bank_questions_workspace_id_question_id_index" ON "bank_questions" USING btree ("workspace_id","question_id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "bank_questions_grade_level_id_index" ON "bank_questions" USING btree ("grade_level_id");--> statement-breakpoint
CREATE INDEX "bank_questions_subject_id_index" ON "bank_questions" USING btree ("subject_id");--> statement-breakpoint
ALTER TABLE "questions" ADD CONSTRAINT "questions_bank_question_id_questions_id_fk" FOREIGN KEY ("bank_question_id") REFERENCES "public"."questions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "questions_bank_question_id_index" ON "questions" USING btree ("bank_question_id");--> statement-breakpoint

-- Hand-written (section 8.5): trigger, row-level security and grants.
CREATE TRIGGER bank_questions_set_updated_at BEFORE UPDATE ON "bank_questions"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
ALTER TABLE "bank_questions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "bank_questions" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "bank_questions_own_workspace" ON "bank_questions" FOR ALL TO edu_app
  USING ("workspace_id" = app_current_workspace_id())
  WITH CHECK ("workspace_id" = app_current_workspace_id());--> statement-breakpoint
CREATE POLICY "bank_questions_platform_admin" ON "bank_questions" FOR ALL TO edu_app
  USING (app_is_platform_admin()) WITH CHECK (app_is_platform_admin());--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "bank_questions" TO edu_app;
