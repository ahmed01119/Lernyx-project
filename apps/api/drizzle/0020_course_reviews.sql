CREATE TABLE "course_reviews" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"course_id" uuid NOT NULL,
	"student_user_id" uuid NOT NULL,
	"stars" integer NOT NULL,
	"comment" text,
	"reply" text,
	"replied_at" timestamp with time zone,
	"replied_by_user_id" uuid,
	"report_state" text,
	"report_reason" text,
	"report_note" text,
	"reported_at" timestamp with time zone,
	"reported_by_user_id" uuid,
	"decided_at" timestamp with time zone,
	"decided_by_user_id" uuid,
	"hidden_reason" text,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "course_reviews_stars" CHECK ("course_reviews"."stars" between 1 and 5),
	CONSTRAINT "course_reviews_comment" CHECK (char_length("course_reviews"."comment") between 1 and 500),
	CONSTRAINT "course_reviews_reply" CHECK (char_length("course_reviews"."reply") between 1 and 500),
	CONSTRAINT "course_reviews_report" CHECK (("course_reviews"."report_state" is null) = ("course_reviews"."report_reason" is null) and ("course_reviews"."report_state" is null) = ("course_reviews"."reported_at" is null)),
	CONSTRAINT "course_reviews_hidden" CHECK (("course_reviews"."hidden_reason" is not null) = (coalesce("course_reviews"."report_state", '') = 'UPHELD'))
);
--> statement-breakpoint
ALTER TABLE "course_reviews" ADD CONSTRAINT "course_reviews_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "course_reviews" ADD CONSTRAINT "course_reviews_course_id_courses_id_fk" FOREIGN KEY ("course_id") REFERENCES "public"."courses"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "course_reviews" ADD CONSTRAINT "course_reviews_student_user_id_users_id_fk" FOREIGN KEY ("student_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "course_reviews" ADD CONSTRAINT "course_reviews_replied_by_user_id_users_id_fk" FOREIGN KEY ("replied_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "course_reviews" ADD CONSTRAINT "course_reviews_reported_by_user_id_users_id_fk" FOREIGN KEY ("reported_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "course_reviews" ADD CONSTRAINT "course_reviews_decided_by_user_id_users_id_fk" FOREIGN KEY ("decided_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "course_reviews_one_each" ON "course_reviews" USING btree ("course_id","student_user_id");--> statement-breakpoint
CREATE INDEX "course_reviews_workspace_id_id_index" ON "course_reviews" USING btree ("workspace_id","id");--> statement-breakpoint
CREATE INDEX "course_reviews_student_user_id_index" ON "course_reviews" USING btree ("student_user_id");--> statement-breakpoint
CREATE INDEX "course_reviews_replied_by_user_id_index" ON "course_reviews" USING btree ("replied_by_user_id");--> statement-breakpoint
CREATE INDEX "course_reviews_reported_by_user_id_index" ON "course_reviews" USING btree ("reported_by_user_id");--> statement-breakpoint
CREATE INDEX "course_reviews_decided_by_user_id_index" ON "course_reviews" USING btree ("decided_by_user_id");--> statement-breakpoint
CREATE INDEX "course_reviews_reported" ON "course_reviews" USING btree ("report_state","id") WHERE "course_reviews"."report_state" is not null;--> statement-breakpoint

-- Hand-written (section 8.5): trigger, row-level security and grants.
CREATE TRIGGER course_reviews_set_updated_at BEFORE UPDATE ON "course_reviews"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
ALTER TABLE "course_reviews" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "course_reviews" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "course_reviews_own_workspace" ON "course_reviews" FOR ALL TO edu_app
  USING ("workspace_id" = app_current_workspace_id())
  WITH CHECK ("workspace_id" = app_current_workspace_id());--> statement-breakpoint
CREATE POLICY "course_reviews_platform_admin" ON "course_reviews" FOR ALL TO edu_app
  USING (app_is_platform_admin()) WITH CHECK (app_is_platform_admin());--> statement-breakpoint
-- A student may delete their own rating.
GRANT SELECT, INSERT, UPDATE, DELETE ON "course_reviews" TO edu_app;
