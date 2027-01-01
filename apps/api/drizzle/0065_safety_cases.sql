CREATE TABLE "assistant_cases" (
	"conversation_id" uuid PRIMARY KEY NOT NULL,
	"note" text NOT NULL,
	"handled_at" timestamp with time zone DEFAULT now() NOT NULL,
	"handled_by_user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "assistant_conversations" ADD COLUMN "held" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "assistant_cases" ADD CONSTRAINT "assistant_cases_conversation_id_assistant_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."assistant_conversations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assistant_cases" ADD CONSTRAINT "assistant_cases_handled_by_user_id_users_id_fk" FOREIGN KEY ("handled_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "assistant_cases_handled_by_user_id_index" ON "assistant_cases" USING btree ("handled_by_user_id");--> statement-breakpoint
ALTER TABLE "assistant_conversations" ADD CONSTRAINT "assistant_conversations_held" CHECK (not "assistant_conversations"."held" or "assistant_conversations"."concern" is not null);--> statement-breakpoint

-- Hand-written (section 8.5): triggers, row-level security and grants.
CREATE TRIGGER assistant_cases_set_updated_at BEFORE UPDATE ON "assistant_cases"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
ALTER TABLE "assistant_cases" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "assistant_cases" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
-- No workspace reads what Lernova did.
CREATE POLICY "assistant_cases_platform_admin" ON "assistant_cases" FOR ALL TO edu_app
  USING (app_is_platform_admin()) WITH CHECK (app_is_platform_admin());--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "assistant_cases" TO edu_app;--> statement-breakpoint
-- A held conversation (D123) is its student's and Lernova's, not the workspace's.
ALTER POLICY "assistant_conversations_own_workspace" ON "assistant_conversations"
  USING ("workspace_id" = app_current_workspace_id()
    AND (NOT "held" OR "student_user_id" = app_current_user_id()));--> statement-breakpoint
ALTER POLICY "assistant_questions_own_workspace" ON "assistant_questions"
  USING ("workspace_id" = app_current_workspace_id()
    AND ("student_user_id" = app_current_user_id() OR EXISTS (
      SELECT 1 FROM "assistant_conversations" c
      WHERE c."id" = "conversation_id" AND NOT c."held")));
