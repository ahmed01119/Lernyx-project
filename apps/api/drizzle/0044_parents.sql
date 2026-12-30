CREATE TABLE "parent_profiles" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "parent_codes" (
	"student_user_id" uuid PRIMARY KEY NOT NULL,
	"code_hash" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "parent_codes_code_hash_unique" UNIQUE("code_hash")
);
--> statement-breakpoint
CREATE TABLE "student_guardians" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"student_user_id" uuid NOT NULL,
	"guardian_user_id" uuid NOT NULL,
	"ended_at" timestamp with time zone,
	"ended_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "student_guardians_two_people" CHECK ("student_guardians"."student_user_id" <> "student_guardians"."guardian_user_id"),
	CONSTRAINT "student_guardians_ended" CHECK (("student_guardians"."ended_at" is null) = ("student_guardians"."ended_by_user_id" is null))
);
--> statement-breakpoint
ALTER TABLE "parent_profiles" ADD CONSTRAINT "parent_profiles_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "parent_codes" ADD CONSTRAINT "parent_codes_student_user_id_users_id_fk" FOREIGN KEY ("student_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "student_guardians" ADD CONSTRAINT "student_guardians_student_user_id_users_id_fk" FOREIGN KEY ("student_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "student_guardians" ADD CONSTRAINT "student_guardians_guardian_user_id_users_id_fk" FOREIGN KEY ("guardian_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "student_guardians" ADD CONSTRAINT "student_guardians_ended_by_user_id_users_id_fk" FOREIGN KEY ("ended_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "student_guardians_live" ON "student_guardians" USING btree ("student_user_id","guardian_user_id") WHERE "student_guardians"."ended_at" is null;--> statement-breakpoint
CREATE INDEX "student_guardians_guardian_user_id_index" ON "student_guardians" USING btree ("guardian_user_id");--> statement-breakpoint
CREATE INDEX "student_guardians_ended_by" ON "student_guardians" USING btree ("ended_by_user_id") WHERE "student_guardians"."ended_by_user_id" is not null;--> statement-breakpoint
CREATE TRIGGER parent_profiles_set_updated_at BEFORE UPDATE ON "parent_profiles"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
CREATE TRIGGER parent_codes_set_updated_at BEFORE UPDATE ON "parent_codes"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
CREATE TRIGGER student_guardians_set_updated_at BEFORE UPDATE ON "student_guardians"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
ALTER TABLE "student_guardians" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "student_guardians" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
-- A link is seen, made and ended by its two people only.
CREATE POLICY "student_guardians_own" ON "student_guardians" FOR ALL TO edu_app
  USING ("student_user_id" = app_current_user_id() OR "guardian_user_id" = app_current_user_id())
  WITH CHECK ("student_user_id" = app_current_user_id()
    OR "guardian_user_id" = app_current_user_id());--> statement-breakpoint
CREATE POLICY "student_guardians_platform_admin" ON "student_guardians" FOR ALL TO edu_app
  USING (app_is_platform_admin()) WITH CHECK (app_is_platform_admin());--> statement-breakpoint
-- Links are ended, never deleted.
GRANT SELECT, INSERT, UPDATE ON "student_guardians" TO edu_app;--> statement-breakpoint
-- A code goes once it is used.
GRANT SELECT, INSERT, UPDATE, DELETE ON "parent_codes" TO edu_app;--> statement-breakpoint
-- DELETE on profiles: signing up again before verifying, as another kind of account.
GRANT SELECT, INSERT, DELETE ON "parent_profiles" TO edu_app;--> statement-breakpoint
GRANT DELETE ON "student_profiles" TO edu_app;
