CREATE TYPE "public"."booking_kind" AS ENUM('PLACE', 'WAITLIST');--> statement-breakpoint
CREATE TYPE "public"."booking_status" AS ENUM('PENDING', 'CONFIRMED', 'WAITLISTED', 'DECLINED', 'CANCELLED', 'EXPIRED');--> statement-breakpoint
CREATE TABLE "group_bookings" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"group_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"full_name" text NOT NULL,
	"phone" text NOT NULL,
	"kind" "booking_kind" NOT NULL,
	"status" "booking_status" DEFAULT 'PENDING' NOT NULL,
	"decline_reason" text,
	"decided_by_user_id" uuid,
	"decided_at" timestamp with time zone,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "group_bookings_text" CHECK (char_length("group_bookings"."full_name") between 2 and 80 and char_length("group_bookings"."decline_reason") <= 200),
	CONSTRAINT "group_bookings_decided" CHECK (("group_bookings"."status" = 'PENDING') = ("group_bookings"."decided_at" is null))
);
--> statement-breakpoint
ALTER TABLE "workspace_profiles" ADD COLUMN "accepts_bookings" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "group_bookings" ADD CONSTRAINT "group_bookings_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_bookings" ADD CONSTRAINT "group_bookings_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_bookings" ADD CONSTRAINT "group_bookings_decided_by_user_id_users_id_fk" FOREIGN KEY ("decided_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_bookings" ADD CONSTRAINT "group_bookings_group_fk" FOREIGN KEY ("group_id","workspace_id") REFERENCES "public"."study_groups"("id","workspace_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "group_bookings_one_pending" ON "group_bookings" USING btree ("group_id","user_id") WHERE "group_bookings"."status" = 'PENDING';--> statement-breakpoint
CREATE INDEX "group_bookings_workspace_id_status_created_at_index" ON "group_bookings" USING btree ("workspace_id","status","created_at");--> statement-breakpoint
CREATE INDEX "group_bookings_group_id_workspace_id_index" ON "group_bookings" USING btree ("group_id","workspace_id");--> statement-breakpoint
CREATE INDEX "group_bookings_user_id_status_index" ON "group_bookings" USING btree ("user_id","status");--> statement-breakpoint
CREATE INDEX "group_bookings_due" ON "group_bookings" USING btree ("expires_at") WHERE "group_bookings"."status" = 'PENDING';--> statement-breakpoint
CREATE INDEX "group_bookings_decided_by_user_id_index" ON "group_bookings" USING btree ("decided_by_user_id");--> statement-breakpoint
-- Hand-written below: updated_at trigger, row-level security, privileges.
CREATE TRIGGER group_bookings_set_updated_at BEFORE UPDATE ON "group_bookings"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
ALTER TABLE "group_bookings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "group_bookings" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "group_bookings_own_workspace" ON "group_bookings" FOR ALL TO edu_app
  USING ("workspace_id" = app_current_workspace_id())
  WITH CHECK ("workspace_id" = app_current_workspace_id());--> statement-breakpoint
CREATE POLICY "group_bookings_platform_admin" ON "group_bookings" FOR ALL TO edu_app
  USING (app_is_platform_admin()) WITH CHECK (app_is_platform_admin());--> statement-breakpoint
-- Outside a workspace only: the student's own requests, across centers ("my requests").
CREATE POLICY "group_bookings_own_user" ON "group_bookings" FOR SELECT TO edu_app
  USING ("user_id" = app_current_user_id() AND app_current_workspace_id() IS NULL);--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "group_bookings" TO edu_app;
