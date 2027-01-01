CREATE TYPE "public"."ai_feature" AS ENUM('FAQ');--> statement-breakpoint
CREATE TYPE "public"."ai_run_state" AS ENUM('SENDING', 'SENT', 'DONE', 'FAILED');--> statement-breakpoint
CREATE TYPE "public"."faq_gap" AS ENUM('CONFLICT', 'UNSETTLED');--> statement-breakpoint
CREATE TYPE "public"."faq_status" AS ENUM('DRAFT', 'PUBLISHED', 'DISMISSED');--> statement-breakpoint
CREATE TABLE "ai_settings" (
	"workspace_id" uuid PRIMARY KEY NOT NULL,
	"faq_drafts" boolean NOT NULL,
	"changed_by_user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ai_usage" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"feature" "ai_feature" NOT NULL,
	"state" "ai_run_state" DEFAULT 'SENDING' NOT NULL,
	"model" text NOT NULL,
	"provider_ref" text,
	"ticket_ids" uuid[] NOT NULL,
	"results" integer DEFAULT 0 NOT NULL,
	"input_tokens" integer DEFAULT 0 NOT NULL,
	"output_tokens" integer DEFAULT 0 NOT NULL,
	"cost_micros" integer NOT NULL,
	"error" text,
	"finished_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ai_usage_finished" CHECK (("ai_usage"."state" in ('DONE', 'FAILED')) = ("ai_usage"."finished_at" is not null))
);
--> statement-breakpoint
CREATE TABLE "faq_requests" (
	"faq_id" uuid NOT NULL,
	"ticket_id" uuid NOT NULL,
	"workspace_id" uuid NOT NULL,
	CONSTRAINT "faq_requests_faq_id_ticket_id_pk" PRIMARY KEY("faq_id","ticket_id")
);
--> statement-breakpoint
CREATE TABLE "faqs" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"course_id" uuid NOT NULL,
	"lesson_id" uuid,
	"status" "faq_status" DEFAULT 'DRAFT' NOT NULL,
	"question" text NOT NULL,
	"answer" text NOT NULL,
	"by_ai" boolean DEFAULT false NOT NULL,
	"gap" "faq_gap",
	"updated_by_user_id" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "faqs_published_answered" CHECK ("faqs"."status" <> 'PUBLISHED' or "faqs"."answer" <> '')
);
--> statement-breakpoint
ALTER TABLE "tickets" ADD COLUMN "faq_reads" smallint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "ai_settings" ADD CONSTRAINT "ai_settings_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_settings" ADD CONSTRAINT "ai_settings_changed_by_user_id_users_id_fk" FOREIGN KEY ("changed_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_usage" ADD CONSTRAINT "ai_usage_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "faq_requests" ADD CONSTRAINT "faq_requests_faq_id_faqs_id_fk" FOREIGN KEY ("faq_id") REFERENCES "public"."faqs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "faq_requests" ADD CONSTRAINT "faq_requests_ticket_id_tickets_id_fk" FOREIGN KEY ("ticket_id") REFERENCES "public"."tickets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "faq_requests" ADD CONSTRAINT "faq_requests_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "faqs" ADD CONSTRAINT "faqs_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "faqs" ADD CONSTRAINT "faqs_course_id_courses_id_fk" FOREIGN KEY ("course_id") REFERENCES "public"."courses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "faqs" ADD CONSTRAINT "faqs_lesson_id_lessons_id_fk" FOREIGN KEY ("lesson_id") REFERENCES "public"."lessons"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "faqs" ADD CONSTRAINT "faqs_updated_by_user_id_users_id_fk" FOREIGN KEY ("updated_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ai_settings_changed_by_user_id_index" ON "ai_settings" USING btree ("changed_by_user_id");--> statement-breakpoint
CREATE INDEX "ai_usage_by_workspace" ON "ai_usage" USING btree ("workspace_id","feature","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "ai_usage_by_time" ON "ai_usage" USING btree ("created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "ai_usage_one_open" ON "ai_usage" USING btree ("workspace_id","feature") WHERE "ai_usage"."state" in ('SENDING', 'SENT');--> statement-breakpoint
CREATE INDEX "faq_requests_ticket_id_index" ON "faq_requests" USING btree ("ticket_id");--> statement-breakpoint
CREATE INDEX "faq_requests_workspace_id_index" ON "faq_requests" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "faqs_by_workspace" ON "faqs" USING btree ("workspace_id","status","id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "faqs_by_course" ON "faqs" USING btree ("course_id","status");--> statement-breakpoint
CREATE INDEX "faqs_lesson_id_index" ON "faqs" USING btree ("lesson_id");--> statement-breakpoint
CREATE INDEX "faqs_updated_by_user_id_index" ON "faqs" USING btree ("updated_by_user_id");--> statement-breakpoint

-- Hand-written (section 8.5): triggers, row-level security and grants.
CREATE TRIGGER faqs_set_updated_at BEFORE UPDATE ON "faqs"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
CREATE TRIGGER ai_settings_set_updated_at BEFORE UPDATE ON "ai_settings"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
CREATE TRIGGER ai_usage_set_updated_at BEFORE UPDATE ON "ai_usage"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
ALTER TABLE "faqs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "faqs" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "faqs_own_workspace" ON "faqs" FOR ALL TO edu_app
  USING ("workspace_id" = app_current_workspace_id())
  WITH CHECK ("workspace_id" = app_current_workspace_id());--> statement-breakpoint
CREATE POLICY "faqs_platform_admin" ON "faqs" FOR ALL TO edu_app
  USING (app_is_platform_admin()) WITH CHECK (app_is_platform_admin());--> statement-breakpoint
ALTER TABLE "faq_requests" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "faq_requests" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "faq_requests_own_workspace" ON "faq_requests" FOR ALL TO edu_app
  USING ("workspace_id" = app_current_workspace_id())
  WITH CHECK ("workspace_id" = app_current_workspace_id());--> statement-breakpoint
CREATE POLICY "faq_requests_platform_admin" ON "faq_requests" FOR ALL TO edu_app
  USING (app_is_platform_admin()) WITH CHECK (app_is_platform_admin());--> statement-breakpoint
ALTER TABLE "ai_settings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "ai_settings" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "ai_settings_own_workspace" ON "ai_settings" FOR ALL TO edu_app
  USING ("workspace_id" = app_current_workspace_id())
  WITH CHECK ("workspace_id" = app_current_workspace_id());--> statement-breakpoint
CREATE POLICY "ai_settings_platform_admin" ON "ai_settings" FOR ALL TO edu_app
  USING (app_is_platform_admin()) WITH CHECK (app_is_platform_admin());--> statement-breakpoint
ALTER TABLE "ai_usage" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "ai_usage" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "ai_usage_own_workspace" ON "ai_usage" FOR ALL TO edu_app
  USING ("workspace_id" = app_current_workspace_id())
  WITH CHECK ("workspace_id" = app_current_workspace_id());--> statement-breakpoint
CREATE POLICY "ai_usage_platform_admin" ON "ai_usage" FOR ALL TO edu_app
  USING (app_is_platform_admin()) WITH CHECK (app_is_platform_admin());--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "faqs", "faq_requests" TO edu_app;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "ai_settings", "ai_usage" TO edu_app;
