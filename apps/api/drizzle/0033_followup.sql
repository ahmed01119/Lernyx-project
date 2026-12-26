CREATE TYPE "public"."alert_rule" AS ENUM('INACTIVE', 'BEHIND', 'MISSED_EXAM', 'LOW_SCORE', 'ACCESS_ENDING', 'HELP_WAITING');--> statement-breakpoint
CREATE TYPE "public"."alert_status" AS ENUM('OPEN', 'RESOLVED', 'DISMISSED');--> statement-breakpoint
CREATE TYPE "public"."contact_method" AS ENUM('CALL', 'WHATSAPP', 'MESSAGE');--> statement-breakpoint
CREATE TYPE "public"."contact_outcome" AS ENUM('REACHED', 'NO_ANSWER', 'PROMISED');--> statement-breakpoint
CREATE TABLE "alert_rules" (
	"workspace_id" uuid NOT NULL,
	"rule" "alert_rule" NOT NULL,
	"enabled" boolean NOT NULL,
	"value" integer,
	"updated_by_user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "alert_rules_workspace_id_rule_pk" PRIMARY KEY("workspace_id","rule")
);
--> statement-breakpoint
CREATE TABLE "followup_contacts" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"student_user_id" uuid NOT NULL,
	"by_user_id" uuid NOT NULL,
	"method" "contact_method" NOT NULL,
	"outcome" "contact_outcome" NOT NULL,
	"note" text,
	"next_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "followup_contacts_note" CHECK (char_length(coalesce("followup_contacts"."note", '')) <= 1000)
);
--> statement-breakpoint
CREATE TABLE "student_alerts" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"student_user_id" uuid NOT NULL,
	"rule" "alert_rule" NOT NULL,
	"key" text NOT NULL,
	"course_id" uuid,
	"course_title" text,
	"target_id" uuid,
	"details" jsonb NOT NULL,
	"status" "alert_status" DEFAULT 'OPEN' NOT NULL,
	"opened_at" timestamp with time zone DEFAULT now() NOT NULL,
	"seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"closed_at" timestamp with time zone,
	"closed_by_user_id" uuid,
	"reason" text,
	"cause_gone" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "student_alerts_closed" CHECK (("student_alerts"."status" = 'OPEN') = ("student_alerts"."closed_at" is null)),
	CONSTRAINT "student_alerts_reason" CHECK (char_length(coalesce("student_alerts"."reason", '')) <= 300),
	CONSTRAINT "student_alerts_not_help" CHECK ("student_alerts"."rule" <> 'HELP_WAITING')
);
--> statement-breakpoint
CREATE TABLE "student_followups" (
	"workspace_id" uuid NOT NULL,
	"student_user_id" uuid NOT NULL,
	"holder_user_id" uuid,
	"held_at" timestamp with time zone,
	"next_at" timestamp with time zone,
	"next_for_user_id" uuid,
	"next_told_at" timestamp with time zone,
	"last_contact_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "student_followups_workspace_id_student_user_id_pk" PRIMARY KEY("workspace_id","student_user_id")
);
--> statement-breakpoint
ALTER TABLE "tickets" ADD COLUMN "late_told_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "alert_rules" ADD CONSTRAINT "alert_rules_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "alert_rules" ADD CONSTRAINT "alert_rules_updated_by_user_id_users_id_fk" FOREIGN KEY ("updated_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "followup_contacts" ADD CONSTRAINT "followup_contacts_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "followup_contacts" ADD CONSTRAINT "followup_contacts_student_user_id_users_id_fk" FOREIGN KEY ("student_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "followup_contacts" ADD CONSTRAINT "followup_contacts_by_user_id_users_id_fk" FOREIGN KEY ("by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "student_alerts" ADD CONSTRAINT "student_alerts_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "student_alerts" ADD CONSTRAINT "student_alerts_student_user_id_users_id_fk" FOREIGN KEY ("student_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "student_alerts" ADD CONSTRAINT "student_alerts_closed_by_user_id_users_id_fk" FOREIGN KEY ("closed_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "student_followups" ADD CONSTRAINT "student_followups_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "student_followups" ADD CONSTRAINT "student_followups_student_user_id_users_id_fk" FOREIGN KEY ("student_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "student_followups" ADD CONSTRAINT "student_followups_holder_user_id_users_id_fk" FOREIGN KEY ("holder_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "student_followups" ADD CONSTRAINT "student_followups_next_for_user_id_users_id_fk" FOREIGN KEY ("next_for_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "alert_rules_updated_by_user_id_index" ON "alert_rules" USING btree ("updated_by_user_id");--> statement-breakpoint
CREATE INDEX "followup_contacts_workspace_id_student_user_id_created_at_index" ON "followup_contacts" USING btree ("workspace_id","student_user_id","created_at");--> statement-breakpoint
CREATE INDEX "followup_contacts_student_user_id_index" ON "followup_contacts" USING btree ("student_user_id");--> statement-breakpoint
CREATE INDEX "followup_contacts_by_user_id_index" ON "followup_contacts" USING btree ("by_user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "student_alerts_one_open" ON "student_alerts" USING btree ("workspace_id","student_user_id","key") WHERE "student_alerts"."status" = 'OPEN';--> statement-breakpoint
CREATE INDEX "student_alerts_open" ON "student_alerts" USING btree ("workspace_id","student_user_id") WHERE "student_alerts"."status" = 'OPEN';--> statement-breakpoint
CREATE INDEX "student_alerts_held_closed" ON "student_alerts" USING btree ("workspace_id","student_user_id","key") WHERE "student_alerts"."status" <> 'OPEN' and not "student_alerts"."cause_gone";--> statement-breakpoint
CREATE INDEX "student_alerts_student_user_id_index" ON "student_alerts" USING btree ("student_user_id");--> statement-breakpoint
CREATE INDEX "student_alerts_closed_by_user_id_index" ON "student_alerts" USING btree ("closed_by_user_id");--> statement-breakpoint
CREATE INDEX "student_followups_held" ON "student_followups" USING btree ("workspace_id","holder_user_id") WHERE "student_followups"."holder_user_id" is not null;--> statement-breakpoint
CREATE INDEX "student_followups_due" ON "student_followups" USING btree ("next_at") WHERE "student_followups"."next_at" is not null and "student_followups"."next_told_at" is null;--> statement-breakpoint
CREATE INDEX "student_followups_student_user_id_index" ON "student_followups" USING btree ("student_user_id");--> statement-breakpoint
CREATE INDEX "student_followups_holder_user_id_index" ON "student_followups" USING btree ("holder_user_id");--> statement-breakpoint
CREATE INDEX "student_followups_next_for_user_id_index" ON "student_followups" USING btree ("next_for_user_id");--> statement-breakpoint
CREATE INDEX "tickets_waiting" ON "tickets" USING btree ("last_at") WHERE "tickets"."status" = 'NEW';--> statement-breakpoint
CREATE TRIGGER alert_rules_set_updated_at BEFORE UPDATE ON "alert_rules"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
CREATE TRIGGER student_alerts_set_updated_at BEFORE UPDATE ON "student_alerts"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
CREATE TRIGGER student_followups_set_updated_at BEFORE UPDATE ON "student_followups"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
ALTER TABLE "alert_rules" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "alert_rules" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "alert_rules_own_workspace" ON "alert_rules" FOR ALL TO edu_app
  USING ("workspace_id" = app_current_workspace_id())
  WITH CHECK ("workspace_id" = app_current_workspace_id());--> statement-breakpoint
CREATE POLICY "alert_rules_platform_admin" ON "alert_rules" FOR ALL TO edu_app
  USING (app_is_platform_admin()) WITH CHECK (app_is_platform_admin());--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "alert_rules" TO edu_app;--> statement-breakpoint
-- What the team writes about a student never reaches that student, even in a transaction scoped
-- to the teacher's workspace (asking for help runs there).
ALTER TABLE "student_alerts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "student_alerts" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "student_alerts_own_workspace" ON "student_alerts" FOR ALL TO edu_app
  USING ("workspace_id" = app_current_workspace_id()
    AND "student_user_id" IS DISTINCT FROM app_current_user_id())
  WITH CHECK ("workspace_id" = app_current_workspace_id()
    AND "student_user_id" IS DISTINCT FROM app_current_user_id());--> statement-breakpoint
CREATE POLICY "student_alerts_platform_admin" ON "student_alerts" FOR ALL TO edu_app
  USING (app_is_platform_admin()) WITH CHECK (app_is_platform_admin());--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "student_alerts" TO edu_app;--> statement-breakpoint
ALTER TABLE "student_followups" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "student_followups" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "student_followups_own_workspace" ON "student_followups" FOR ALL TO edu_app
  USING ("workspace_id" = app_current_workspace_id()
    AND "student_user_id" IS DISTINCT FROM app_current_user_id())
  WITH CHECK ("workspace_id" = app_current_workspace_id()
    AND "student_user_id" IS DISTINCT FROM app_current_user_id());--> statement-breakpoint
CREATE POLICY "student_followups_platform_admin" ON "student_followups" FOR ALL TO edu_app
  USING (app_is_platform_admin()) WITH CHECK (app_is_platform_admin());--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "student_followups" TO edu_app;--> statement-breakpoint
-- Calls are written once and never changed.
ALTER TABLE "followup_contacts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "followup_contacts" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "followup_contacts_own_workspace" ON "followup_contacts" FOR ALL TO edu_app
  USING ("workspace_id" = app_current_workspace_id()
    AND "student_user_id" IS DISTINCT FROM app_current_user_id())
  WITH CHECK ("workspace_id" = app_current_workspace_id()
    AND "student_user_id" IS DISTINCT FROM app_current_user_id());--> statement-breakpoint
CREATE POLICY "followup_contacts_platform_admin" ON "followup_contacts" FOR ALL TO edu_app
  USING (app_is_platform_admin()) WITH CHECK (app_is_platform_admin());--> statement-breakpoint
GRANT SELECT, INSERT ON "followup_contacts" TO edu_app;--> statement-breakpoint
-- The follow-up list needs `learning.alert.view`: the preset "Student affairs" role, which follows
-- students up, gets it in every workspace where the role still has its preset name.
UPDATE "workspace_roles" SET "permissions" = array_append("permissions", 'learning.alert.view')
  WHERE "preset_key" = 'STUDENT_AFFAIRS' AND "name" = 'Student affairs'
    AND NOT ('learning.alert.view' = ANY ("permissions"));
