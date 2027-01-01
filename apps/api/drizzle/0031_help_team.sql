CREATE TYPE "public"."ticket_event_kind" AS ENUM('CLAIMED', 'ASSIGNED', 'UNASSIGNED', 'ESCALATED', 'CLOSED');--> statement-breakpoint
CREATE TABLE "ticket_events" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"ticket_id" uuid NOT NULL,
	"student_user_id" uuid NOT NULL,
	"kind" "ticket_event_kind" NOT NULL,
	"actor_user_id" uuid,
	"target_user_id" uuid,
	"for_student" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "ticket_messages" ADD COLUMN "internal" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "tickets" ADD COLUMN "assignee_user_id" uuid;--> statement-breakpoint
ALTER TABLE "tickets" ADD COLUMN "assigned_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "tickets" ADD COLUMN "escalated_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "ticket_events" ADD CONSTRAINT "ticket_events_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ticket_events" ADD CONSTRAINT "ticket_events_ticket_id_tickets_id_fk" FOREIGN KEY ("ticket_id") REFERENCES "public"."tickets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ticket_events" ADD CONSTRAINT "ticket_events_student_user_id_users_id_fk" FOREIGN KEY ("student_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ticket_events" ADD CONSTRAINT "ticket_events_actor_user_id_users_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ticket_events" ADD CONSTRAINT "ticket_events_target_user_id_users_id_fk" FOREIGN KEY ("target_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ticket_events_ticket_id_created_at_index" ON "ticket_events" USING btree ("ticket_id","created_at");--> statement-breakpoint
CREATE INDEX "ticket_events_workspace_id_index" ON "ticket_events" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "ticket_events_student_user_id_index" ON "ticket_events" USING btree ("student_user_id");--> statement-breakpoint
CREATE INDEX "ticket_events_actor_user_id_index" ON "ticket_events" USING btree ("actor_user_id");--> statement-breakpoint
CREATE INDEX "ticket_events_target_user_id_index" ON "ticket_events" USING btree ("target_user_id");--> statement-breakpoint
ALTER TABLE "tickets" ADD CONSTRAINT "tickets_assignee_user_id_users_id_fk" FOREIGN KEY ("assignee_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "tickets_held" ON "tickets" USING btree ("workspace_id","assignee_user_id") WHERE "tickets"."status" <> 'CLOSED';--> statement-breakpoint
CREATE INDEX "tickets_assignee_user_id_index" ON "tickets" USING btree ("assignee_user_id");--> statement-breakpoint
ALTER TABLE "ticket_messages" ADD CONSTRAINT "ticket_messages_internal" CHECK (not "ticket_messages"."internal" or "ticket_messages"."from_team");--> statement-breakpoint
-- The team's notes never reach the request's student, even in a transaction scoped to the
-- teacher's workspace (asking and replying run there). Platform admins still read everything.
DROP POLICY "ticket_messages_own_workspace" ON "ticket_messages";--> statement-breakpoint
DROP POLICY "ticket_messages_own_user" ON "ticket_messages";--> statement-breakpoint
CREATE POLICY "ticket_messages_own_workspace" ON "ticket_messages" FOR ALL TO edu_app
  USING ("workspace_id" = app_current_workspace_id()
    AND (NOT "internal" OR "student_user_id" IS DISTINCT FROM app_current_user_id()))
  WITH CHECK ("workspace_id" = app_current_workspace_id()
    AND (NOT "internal" OR "student_user_id" IS DISTINCT FROM app_current_user_id()));--> statement-breakpoint
CREATE POLICY "ticket_messages_own_user" ON "ticket_messages" FOR SELECT TO edu_app
  USING ("student_user_id" = app_current_user_id() AND NOT "internal");--> statement-breakpoint
-- The history: written once, never changed. The student reads only the lines meant for them.
ALTER TABLE "ticket_events" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "ticket_events" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "ticket_events_own_workspace" ON "ticket_events" FOR ALL TO edu_app
  USING ("workspace_id" = app_current_workspace_id()
    AND ("for_student" OR "student_user_id" IS DISTINCT FROM app_current_user_id()))
  WITH CHECK ("workspace_id" = app_current_workspace_id());--> statement-breakpoint
CREATE POLICY "ticket_events_own_user" ON "ticket_events" FOR SELECT TO edu_app
  USING ("student_user_id" = app_current_user_id() AND "for_student");--> statement-breakpoint
CREATE POLICY "ticket_events_platform_admin" ON "ticket_events" FOR ALL TO edu_app
  USING (app_is_platform_admin()) WITH CHECK (app_is_platform_admin());--> statement-breakpoint
GRANT SELECT, INSERT ON "ticket_events" TO edu_app;
