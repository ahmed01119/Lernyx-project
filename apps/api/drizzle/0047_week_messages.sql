CREATE TABLE "week_message_optins" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "week_messages" (
	"guardian_user_id" uuid NOT NULL,
	"student_user_id" uuid NOT NULL,
	"week" date NOT NULL,
	"status" text NOT NULL,
	"attempts" smallint DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "week_messages_guardian_user_id_student_user_id_week_pk" PRIMARY KEY("guardian_user_id","student_user_id","week"),
	CONSTRAINT "week_messages_status" CHECK ("week_messages"."status" in ('SENDING', 'SENT', 'FAILED', 'SKIPPED'))
);
--> statement-breakpoint
ALTER TABLE "week_message_optins" ADD CONSTRAINT "week_message_optins_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "week_messages" ADD CONSTRAINT "week_messages_guardian_user_id_users_id_fk" FOREIGN KEY ("guardian_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "week_messages" ADD CONSTRAINT "week_messages_student_user_id_users_id_fk" FOREIGN KEY ("student_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "week_messages_student_user_id_index" ON "week_messages" USING btree ("student_user_id");--> statement-breakpoint
CREATE TRIGGER week_message_optins_set_updated_at BEFORE UPDATE ON "week_message_optins"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
CREATE TRIGGER week_messages_set_updated_at BEFORE UPDATE ON "week_messages"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
ALTER TABLE "week_message_optins" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "week_message_optins" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "week_message_optins_own" ON "week_message_optins" FOR ALL TO edu_app
  USING ("user_id" = app_current_user_id()) WITH CHECK ("user_id" = app_current_user_id());--> statement-breakpoint
CREATE POLICY "week_message_optins_platform_admin" ON "week_message_optins" FOR ALL TO edu_app
  USING (app_is_platform_admin()) WITH CHECK (app_is_platform_admin());--> statement-breakpoint
ALTER TABLE "week_messages" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "week_messages" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
-- What was sent is the worker's bookkeeping: nobody reads it in their own scope.
CREATE POLICY "week_messages_platform_admin" ON "week_messages" FOR ALL TO edu_app
  USING (app_is_platform_admin()) WITH CHECK (app_is_platform_admin());--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON "week_message_optins" TO edu_app;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "week_messages" TO edu_app;
