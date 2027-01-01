CREATE TYPE "public"."waitlist_status" AS ENUM('WAITING', 'OFFERED', 'ENROLLED', 'DECLINED', 'EXPIRED', 'REMOVED');--> statement-breakpoint
CREATE TABLE "group_waitlist" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"group_id" uuid NOT NULL,
	"student_id" uuid NOT NULL,
	"status" "waitlist_status" DEFAULT 'WAITING' NOT NULL,
	"offered_at" timestamp with time zone,
	"offer_expires_at" timestamp with time zone,
	"decided_at" timestamp with time zone,
	"created_by_user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "group_waitlist_offer" CHECK (("group_waitlist"."status" <> 'OFFERED' or "group_waitlist"."offer_expires_at" is not null)
        and ("group_waitlist"."offered_at" is null) = ("group_waitlist"."offer_expires_at" is null))
);
--> statement-breakpoint
ALTER TABLE "group_waitlist" ADD CONSTRAINT "group_waitlist_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_waitlist" ADD CONSTRAINT "group_waitlist_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_waitlist" ADD CONSTRAINT "group_waitlist_group_fk" FOREIGN KEY ("group_id","workspace_id") REFERENCES "public"."study_groups"("id","workspace_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_waitlist" ADD CONSTRAINT "group_waitlist_student_fk" FOREIGN KEY ("student_id","workspace_id") REFERENCES "public"."center_students"("id","workspace_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "group_waitlist_one_open" ON "group_waitlist" USING btree ("group_id","student_id") WHERE "group_waitlist"."status" in ('WAITING', 'OFFERED');--> statement-breakpoint
CREATE INDEX "group_waitlist_group_id_workspace_id_status_created_at_index" ON "group_waitlist" USING btree ("group_id","workspace_id","status","created_at");--> statement-breakpoint
CREATE INDEX "group_waitlist_student_id_workspace_id_index" ON "group_waitlist" USING btree ("student_id","workspace_id");--> statement-breakpoint
CREATE INDEX "group_waitlist_offers_due" ON "group_waitlist" USING btree ("offer_expires_at") WHERE "group_waitlist"."status" = 'OFFERED';--> statement-breakpoint
CREATE INDEX "group_waitlist_created_by_user_id_index" ON "group_waitlist" USING btree ("created_by_user_id");--> statement-breakpoint
-- Hand-written below: updated_at trigger, row-level security, privileges.
CREATE TRIGGER group_waitlist_set_updated_at BEFORE UPDATE ON "group_waitlist"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
ALTER TABLE "group_waitlist" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "group_waitlist" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "group_waitlist_own_workspace" ON "group_waitlist" FOR ALL TO edu_app
  USING ("workspace_id" = app_current_workspace_id())
  WITH CHECK ("workspace_id" = app_current_workspace_id());--> statement-breakpoint
CREATE POLICY "group_waitlist_platform_admin" ON "group_waitlist" FOR ALL TO edu_app
  USING (app_is_platform_admin()) WITH CHECK (app_is_platform_admin());--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "group_waitlist" TO edu_app;
