CREATE TYPE "public"."center_payment_method" AS ENUM('CASH', 'TRANSFER');--> statement-breakpoint
CREATE TYPE "public"."center_due_kind" AS ENUM('MONTH', 'SESSION');--> statement-breakpoint
CREATE TABLE "center_dues" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"student_id" uuid NOT NULL,
	"group_id" uuid NOT NULL,
	"enrollment_id" uuid NOT NULL,
	"kind" "center_due_kind" NOT NULL,
	"month" date,
	"session_id" uuid,
	"due_on" timestamp with time zone NOT NULL,
	"amount_piasters" integer NOT NULL,
	"discount_piasters" integer DEFAULT 0 NOT NULL,
	"discount_reason" text,
	"discounted_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "center_dues_id_workspace" UNIQUE("id","workspace_id"),
	CONSTRAINT "center_dues_kind" CHECK (("center_dues"."kind" = 'MONTH') = ("center_dues"."month" is not null)
        and ("center_dues"."kind" = 'SESSION') = ("center_dues"."session_id" is not null)),
	CONSTRAINT "center_dues_money" CHECK ("center_dues"."amount_piasters" > 0 and "center_dues"."discount_piasters" between 0 and "center_dues"."amount_piasters"
        and ("center_dues"."discount_piasters" > 0) = ("center_dues"."discount_reason" is not null)
        and ("center_dues"."discount_piasters" > 0) = ("center_dues"."discounted_by_user_id" is not null)
        and char_length("center_dues"."discount_reason") <= 200)
);
--> statement-breakpoint
CREATE TABLE "center_receipts" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"number" integer NOT NULL,
	"student_id" uuid NOT NULL,
	"amount_piasters" integer NOT NULL,
	"method" "center_payment_method" NOT NULL,
	"note" text,
	"branch_id" uuid,
	"collected_by_user_id" uuid NOT NULL,
	"voided_at" timestamp with time zone,
	"voided_by_user_id" uuid,
	"void_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "center_receipts_money" CHECK ("center_receipts"."amount_piasters" > 0 and "center_receipts"."number" > 0 and char_length("center_receipts"."note") <= 200),
	CONSTRAINT "center_receipts_void" CHECK (("center_receipts"."voided_at" is null) = ("center_receipts"."voided_by_user_id" is null)
        and ("center_receipts"."voided_at" is null) = ("center_receipts"."void_reason" is null)
        and char_length("center_receipts"."void_reason") <= 200)
);
--> statement-breakpoint
ALTER TABLE "center_dues" ADD CONSTRAINT "center_dues_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "center_dues" ADD CONSTRAINT "center_dues_discounted_by_user_id_users_id_fk" FOREIGN KEY ("discounted_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "center_dues" ADD CONSTRAINT "center_dues_student_fk" FOREIGN KEY ("student_id","workspace_id") REFERENCES "public"."center_students"("id","workspace_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "center_dues" ADD CONSTRAINT "center_dues_group_fk" FOREIGN KEY ("group_id","workspace_id") REFERENCES "public"."study_groups"("id","workspace_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "center_dues" ADD CONSTRAINT "center_dues_session_fk" FOREIGN KEY ("session_id","workspace_id") REFERENCES "public"."group_sessions"("id","workspace_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "center_dues" ADD CONSTRAINT "center_dues_enrollment_fk" FOREIGN KEY ("enrollment_id") REFERENCES "public"."group_enrollments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "center_receipts" ADD CONSTRAINT "center_receipts_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "center_receipts" ADD CONSTRAINT "center_receipts_collected_by_user_id_users_id_fk" FOREIGN KEY ("collected_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "center_receipts" ADD CONSTRAINT "center_receipts_voided_by_user_id_users_id_fk" FOREIGN KEY ("voided_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "center_receipts" ADD CONSTRAINT "center_receipts_student_fk" FOREIGN KEY ("student_id","workspace_id") REFERENCES "public"."center_students"("id","workspace_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "center_receipts" ADD CONSTRAINT "center_receipts_branch_fk" FOREIGN KEY ("branch_id","workspace_id") REFERENCES "public"."branches"("id","workspace_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "center_dues_one_month" ON "center_dues" USING btree ("enrollment_id","month") WHERE "center_dues"."month" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "center_dues_one_session" ON "center_dues" USING btree ("student_id","session_id") WHERE "center_dues"."session_id" is not null;--> statement-breakpoint
CREATE INDEX "center_dues_student_id_workspace_id_due_on_index" ON "center_dues" USING btree ("student_id","workspace_id","due_on");--> statement-breakpoint
CREATE INDEX "center_dues_group_id_workspace_id_index" ON "center_dues" USING btree ("group_id","workspace_id");--> statement-breakpoint
CREATE INDEX "center_dues_session_id_index" ON "center_dues" USING btree ("session_id");--> statement-breakpoint
CREATE INDEX "center_dues_discounted_by_user_id_index" ON "center_dues" USING btree ("discounted_by_user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "center_receipts_number_unique" ON "center_receipts" USING btree ("workspace_id","number");--> statement-breakpoint
CREATE INDEX "center_receipts_student_id_workspace_id_index" ON "center_receipts" USING btree ("student_id","workspace_id");--> statement-breakpoint
CREATE INDEX "center_receipts_workspace_id_created_at_index" ON "center_receipts" USING btree ("workspace_id","created_at");--> statement-breakpoint
CREATE INDEX "center_receipts_branch_id_index" ON "center_receipts" USING btree ("branch_id");--> statement-breakpoint
CREATE INDEX "center_receipts_collected_by_user_id_index" ON "center_receipts" USING btree ("collected_by_user_id");--> statement-breakpoint
CREATE INDEX "center_receipts_voided_by_user_id_index" ON "center_receipts" USING btree ("voided_by_user_id");--> statement-breakpoint
-- Hand-written below: updated_at triggers, row-level security, privileges, the Manager role.
CREATE TRIGGER center_dues_set_updated_at BEFORE UPDATE ON "center_dues"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
ALTER TABLE "center_dues" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "center_dues" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "center_dues_own_workspace" ON "center_dues" FOR ALL TO edu_app
  USING ("workspace_id" = app_current_workspace_id())
  WITH CHECK ("workspace_id" = app_current_workspace_id());--> statement-breakpoint
CREATE POLICY "center_dues_platform_admin" ON "center_dues" FOR ALL TO edu_app
  USING (app_is_platform_admin()) WITH CHECK (app_is_platform_admin());--> statement-breakpoint
-- A session due goes when its mark no longer counts.
GRANT SELECT, INSERT, UPDATE, DELETE ON "center_dues" TO edu_app;--> statement-breakpoint
CREATE TRIGGER center_receipts_set_updated_at BEFORE UPDATE ON "center_receipts"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
ALTER TABLE "center_receipts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "center_receipts" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "center_receipts_own_workspace" ON "center_receipts" FOR ALL TO edu_app
  USING ("workspace_id" = app_current_workspace_id())
  WITH CHECK ("workspace_id" = app_current_workspace_id());--> statement-breakpoint
CREATE POLICY "center_receipts_platform_admin" ON "center_receipts" FOR ALL TO edu_app
  USING (app_is_platform_admin()) WITH CHECK (app_is_platform_admin());--> statement-breakpoint
-- Receipts are voided, never deleted.
GRANT SELECT, INSERT, UPDATE ON "center_receipts" TO edu_app;--> statement-breakpoint
-- A center's preset "Manager" role holds everything staff can hold (D97), where it keeps its name.
UPDATE "workspace_roles" SET "permissions" = array_append("permissions", 'centers.payment.adjust')
  WHERE "preset_key" = 'MANAGER' AND "name" = 'Manager'
    AND NOT ('centers.payment.adjust' = ANY ("permissions"));
