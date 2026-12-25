CREATE TYPE "public"."ticket_status" AS ENUM('NEW', 'ANSWERED', 'CLOSED');--> statement-breakpoint
CREATE TYPE "public"."ticket_type" AS ENUM('HELP');--> statement-breakpoint
CREATE TABLE "ticket_messages" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"ticket_id" uuid NOT NULL,
	"student_user_id" uuid NOT NULL,
	"author_user_id" uuid NOT NULL,
	"from_team" boolean NOT NULL,
	"body" text NOT NULL,
	"picture_ref" text,
	"picture_bytes" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ticket_messages_picture" CHECK (("ticket_messages"."picture_ref" is null) = ("ticket_messages"."picture_bytes" is null))
);
--> statement-breakpoint
CREATE TABLE "tickets" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"type" "ticket_type" DEFAULT 'HELP' NOT NULL,
	"status" "ticket_status" DEFAULT 'NEW' NOT NULL,
	"student_user_id" uuid NOT NULL,
	"course_id" uuid NOT NULL,
	"about" jsonb NOT NULL,
	"message_count" integer DEFAULT 1 NOT NULL,
	"last_at" timestamp with time zone DEFAULT now() NOT NULL,
	"answered_at" timestamp with time zone,
	"closed_at" timestamp with time zone,
	"closed_by_user_id" uuid,
	"closed_by_timer" boolean DEFAULT false NOT NULL,
	"pictures_removed_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tickets_closed" CHECK (("tickets"."status" = 'CLOSED') = ("tickets"."closed_at" is not null))
);
--> statement-breakpoint
ALTER TABLE "ticket_messages" ADD CONSTRAINT "ticket_messages_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ticket_messages" ADD CONSTRAINT "ticket_messages_ticket_id_tickets_id_fk" FOREIGN KEY ("ticket_id") REFERENCES "public"."tickets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ticket_messages" ADD CONSTRAINT "ticket_messages_student_user_id_users_id_fk" FOREIGN KEY ("student_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ticket_messages" ADD CONSTRAINT "ticket_messages_author_user_id_users_id_fk" FOREIGN KEY ("author_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tickets" ADD CONSTRAINT "tickets_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tickets" ADD CONSTRAINT "tickets_student_user_id_users_id_fk" FOREIGN KEY ("student_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tickets" ADD CONSTRAINT "tickets_closed_by_user_id_users_id_fk" FOREIGN KEY ("closed_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ticket_messages_ticket_id_created_at_index" ON "ticket_messages" USING btree ("ticket_id","created_at");--> statement-breakpoint
CREATE INDEX "ticket_messages_workspace_id_index" ON "ticket_messages" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "ticket_messages_student_user_id_index" ON "ticket_messages" USING btree ("student_user_id");--> statement-breakpoint
CREATE INDEX "ticket_messages_author_user_id_index" ON "ticket_messages" USING btree ("author_user_id");--> statement-breakpoint
CREATE INDEX "tickets_queue" ON "tickets" USING btree ("workspace_id","status","last_at");--> statement-breakpoint
CREATE INDEX "tickets_by_student" ON "tickets" USING btree ("student_user_id","last_at");--> statement-breakpoint
CREATE INDEX "tickets_open_of_student" ON "tickets" USING btree ("workspace_id","student_user_id") WHERE "tickets"."status" <> 'CLOSED';--> statement-breakpoint
CREATE INDEX "tickets_answered" ON "tickets" USING btree ("answered_at") WHERE "tickets"."status" = 'ANSWERED';--> statement-breakpoint
CREATE INDEX "tickets_pictures_to_remove" ON "tickets" USING btree ("closed_at") WHERE "tickets"."status" = 'CLOSED' and "tickets"."pictures_removed_at" is null;--> statement-breakpoint
CREATE INDEX "tickets_closed_by_user_id_index" ON "tickets" USING btree ("closed_by_user_id");--> statement-breakpoint
CREATE TRIGGER tickets_set_updated_at BEFORE UPDATE ON "tickets"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
CREATE TRIGGER ticket_messages_set_updated_at BEFORE UPDATE ON "ticket_messages"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
ALTER TABLE "tickets" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "tickets" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "tickets_own_workspace" ON "tickets" FOR ALL TO edu_app
  USING ("workspace_id" = app_current_workspace_id())
  WITH CHECK ("workspace_id" = app_current_workspace_id());--> statement-breakpoint
CREATE POLICY "tickets_own_user" ON "tickets" FOR SELECT TO edu_app
  USING ("student_user_id" = app_current_user_id());--> statement-breakpoint
CREATE POLICY "tickets_platform_admin" ON "tickets" FOR ALL TO edu_app
  USING (app_is_platform_admin()) WITH CHECK (app_is_platform_admin());--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "tickets" TO edu_app;--> statement-breakpoint
ALTER TABLE "ticket_messages" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "ticket_messages" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "ticket_messages_own_workspace" ON "ticket_messages" FOR ALL TO edu_app
  USING ("workspace_id" = app_current_workspace_id())
  WITH CHECK ("workspace_id" = app_current_workspace_id());--> statement-breakpoint
CREATE POLICY "ticket_messages_own_user" ON "ticket_messages" FOR SELECT TO edu_app
  USING ("student_user_id" = app_current_user_id());--> statement-breakpoint
CREATE POLICY "ticket_messages_platform_admin" ON "ticket_messages" FOR ALL TO edu_app
  USING (app_is_platform_admin()) WITH CHECK (app_is_platform_admin());--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "ticket_messages" TO edu_app;
