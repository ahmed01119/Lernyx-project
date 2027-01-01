CREATE TYPE "public"."access_source" AS ENUM('MANUAL', 'CODE', 'RECEIPT');--> statement-breakpoint
CREATE TABLE "access_grants" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"student_user_id" uuid NOT NULL,
	"kind" "product_kind" NOT NULL,
	"course_id" uuid,
	"book_id" uuid,
	"ends_on" date,
	"source" "access_source" NOT NULL,
	"product_id" uuid,
	"note" text,
	"granted_by_user_id" uuid,
	"revoked_at" timestamp with time zone,
	"revoked_by_user_id" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "access_grants_target" CHECK (("access_grants"."kind" = 'COURSE' and "access_grants"."course_id" is not null and "access_grants"."book_id" is null)
        or ("access_grants"."kind" = 'BOOK' and "access_grants"."book_id" is not null and "access_grants"."course_id" is null)),
	CONSTRAINT "access_grants_note" CHECK (char_length(coalesce("access_grants"."note", '')) <= 200)
);
--> statement-breakpoint
ALTER TABLE "access_grants" ADD CONSTRAINT "access_grants_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "access_grants" ADD CONSTRAINT "access_grants_student_user_id_users_id_fk" FOREIGN KEY ("student_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "access_grants" ADD CONSTRAINT "access_grants_course_id_courses_id_fk" FOREIGN KEY ("course_id") REFERENCES "public"."courses"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "access_grants" ADD CONSTRAINT "access_grants_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "public"."books"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "access_grants" ADD CONSTRAINT "access_grants_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "access_grants" ADD CONSTRAINT "access_grants_granted_by_user_id_users_id_fk" FOREIGN KEY ("granted_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "access_grants" ADD CONSTRAINT "access_grants_revoked_by_user_id_users_id_fk" FOREIGN KEY ("revoked_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "access_grants_by_workspace" ON "access_grants" USING btree ("workspace_id","id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "access_grants_by_student" ON "access_grants" USING btree ("student_user_id","workspace_id");--> statement-breakpoint
CREATE INDEX "access_grants_course_id_index" ON "access_grants" USING btree ("course_id");--> statement-breakpoint
CREATE INDEX "access_grants_book_id_index" ON "access_grants" USING btree ("book_id");--> statement-breakpoint
CREATE INDEX "access_grants_product_id_index" ON "access_grants" USING btree ("product_id");--> statement-breakpoint
CREATE INDEX "access_grants_granted_by_user_id_index" ON "access_grants" USING btree ("granted_by_user_id");--> statement-breakpoint
CREATE INDEX "access_grants_revoked_by_user_id_index" ON "access_grants" USING btree ("revoked_by_user_id");--> statement-breakpoint

-- Hand-written (section 8.5): trigger, row-level security and grants.
CREATE TRIGGER access_grants_set_updated_at BEFORE UPDATE ON "access_grants"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
ALTER TABLE "access_grants" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "access_grants" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "access_grants_own_workspace" ON "access_grants" FOR ALL TO edu_app
  USING ("workspace_id" = app_current_workspace_id())
  WITH CHECK ("workspace_id" = app_current_workspace_id());--> statement-breakpoint
CREATE POLICY "access_grants_platform_admin" ON "access_grants" FOR ALL TO edu_app
  USING (app_is_platform_admin()) WITH CHECK (app_is_platform_admin());--> statement-breakpoint
-- Grants are never deleted: revoking keeps the row.
GRANT SELECT, INSERT, UPDATE ON "access_grants" TO edu_app;--> statement-breakpoint
-- The new "manage students' access" permission (M2.1b) goes to the preset finance roles.
UPDATE "workspace_roles" SET "permissions" = array_append("permissions", 'students.access.manage')
  WHERE "preset_key" = 'FINANCE' AND NOT 'students.access.manage' = ANY("permissions");
