ALTER TYPE "public"."ai_feature" ADD VALUE 'ASSISTANT';--> statement-breakpoint
CREATE TABLE "lesson_texts" (
	"lesson_id" uuid PRIMARY KEY NOT NULL,
	"workspace_id" uuid NOT NULL,
	"body" text NOT NULL,
	"updated_by_user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "assistant_consents" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"student_user_id" uuid NOT NULL,
	"guardian_user_id" uuid NOT NULL,
	"words_version" smallint NOT NULL,
	"ended_at" timestamp with time zone,
	"ended_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "assistant_consents_two_people" CHECK ("assistant_consents"."student_user_id" <> "assistant_consents"."guardian_user_id"),
	CONSTRAINT "assistant_consents_ended" CHECK (("assistant_consents"."ended_at" is null) = ("assistant_consents"."ended_by_user_id" is null))
);
--> statement-breakpoint
CREATE TABLE "assistant_stops" (
	"workspace_id" uuid NOT NULL,
	"student_user_id" uuid NOT NULL,
	"by_user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "assistant_stops_workspace_id_student_user_id_pk" PRIMARY KEY("workspace_id","student_user_id")
);
--> statement-breakpoint
ALTER TABLE "ai_settings" ADD COLUMN "student_assistant" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "lesson_texts" ADD CONSTRAINT "lesson_texts_lesson_id_lessons_id_fk" FOREIGN KEY ("lesson_id") REFERENCES "public"."lessons"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lesson_texts" ADD CONSTRAINT "lesson_texts_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lesson_texts" ADD CONSTRAINT "lesson_texts_updated_by_user_id_users_id_fk" FOREIGN KEY ("updated_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assistant_consents" ADD CONSTRAINT "assistant_consents_student_user_id_users_id_fk" FOREIGN KEY ("student_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assistant_consents" ADD CONSTRAINT "assistant_consents_guardian_user_id_users_id_fk" FOREIGN KEY ("guardian_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assistant_consents" ADD CONSTRAINT "assistant_consents_ended_by_user_id_users_id_fk" FOREIGN KEY ("ended_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assistant_stops" ADD CONSTRAINT "assistant_stops_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assistant_stops" ADD CONSTRAINT "assistant_stops_student_user_id_users_id_fk" FOREIGN KEY ("student_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assistant_stops" ADD CONSTRAINT "assistant_stops_by_user_id_users_id_fk" FOREIGN KEY ("by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "lesson_texts_workspace_id_index" ON "lesson_texts" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "lesson_texts_updated_by_user_id_index" ON "lesson_texts" USING btree ("updated_by_user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "assistant_consents_live" ON "assistant_consents" USING btree ("student_user_id") WHERE "assistant_consents"."ended_at" is null;--> statement-breakpoint
CREATE INDEX "assistant_consents_student_user_id_index" ON "assistant_consents" USING btree ("student_user_id");--> statement-breakpoint
CREATE INDEX "assistant_consents_guardian_user_id_index" ON "assistant_consents" USING btree ("guardian_user_id");--> statement-breakpoint
CREATE INDEX "assistant_consents_ended_by" ON "assistant_consents" USING btree ("ended_by_user_id") WHERE "assistant_consents"."ended_by_user_id" is not null;--> statement-breakpoint
CREATE INDEX "assistant_stops_student_user_id_index" ON "assistant_stops" USING btree ("student_user_id");--> statement-breakpoint
CREATE INDEX "assistant_stops_by_user_id_index" ON "assistant_stops" USING btree ("by_user_id");--> statement-breakpoint

-- Hand-written (section 8.5): triggers, row-level security and grants. The new 'ASSISTANT' value
-- is not used here: it cannot be before the commit.
CREATE TRIGGER lesson_texts_set_updated_at BEFORE UPDATE ON "lesson_texts"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
CREATE TRIGGER assistant_consents_set_updated_at BEFORE UPDATE ON "assistant_consents"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
ALTER TABLE "lesson_texts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "lesson_texts" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "lesson_texts_own_workspace" ON "lesson_texts" FOR ALL TO edu_app
  USING ("workspace_id" = app_current_workspace_id())
  WITH CHECK ("workspace_id" = app_current_workspace_id());--> statement-breakpoint
CREATE POLICY "lesson_texts_platform_admin" ON "lesson_texts" FOR ALL TO edu_app
  USING (app_is_platform_admin()) WITH CHECK (app_is_platform_admin());--> statement-breakpoint
ALTER TABLE "assistant_stops" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "assistant_stops" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "assistant_stops_own_workspace" ON "assistant_stops" FOR ALL TO edu_app
  USING ("workspace_id" = app_current_workspace_id())
  WITH CHECK ("workspace_id" = app_current_workspace_id());--> statement-breakpoint
CREATE POLICY "assistant_stops_platform_admin" ON "assistant_stops" FOR ALL TO edu_app
  USING (app_is_platform_admin()) WITH CHECK (app_is_platform_admin());--> statement-breakpoint
ALTER TABLE "assistant_consents" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "assistant_consents" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
-- A parent's leave is seen and ended by its two people, but given only by the parent: a student
-- can never give it to themselves.
CREATE POLICY "assistant_consents_own" ON "assistant_consents" FOR SELECT TO edu_app
  USING ("student_user_id" = app_current_user_id() OR "guardian_user_id" = app_current_user_id());--> statement-breakpoint
CREATE POLICY "assistant_consents_end" ON "assistant_consents" FOR UPDATE TO edu_app
  USING ("student_user_id" = app_current_user_id() OR "guardian_user_id" = app_current_user_id())
  WITH CHECK ("student_user_id" = app_current_user_id()
    OR "guardian_user_id" = app_current_user_id());--> statement-breakpoint
CREATE POLICY "assistant_consents_give" ON "assistant_consents" FOR INSERT TO edu_app
  WITH CHECK ("guardian_user_id" = app_current_user_id());--> statement-breakpoint
CREATE POLICY "assistant_consents_platform_admin" ON "assistant_consents" FOR ALL TO edu_app
  USING (app_is_platform_admin()) WITH CHECK (app_is_platform_admin());--> statement-breakpoint
-- Ended, never deleted.
GRANT SELECT, INSERT, UPDATE ON "assistant_consents" TO edu_app;--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON "assistant_stops" TO edu_app;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "lesson_texts" TO edu_app;
