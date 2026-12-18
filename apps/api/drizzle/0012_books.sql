CREATE TYPE "public"."book_status" AS ENUM('DRAFT', 'PUBLISHED', 'ARCHIVED');--> statement-breakpoint
CREATE TABLE "book_courses" (
	"workspace_id" uuid NOT NULL,
	"book_id" uuid NOT NULL,
	"course_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "book_courses_book_id_course_id_pk" PRIMARY KEY("book_id","course_id")
);
--> statement-breakpoint
CREATE TABLE "books" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"status" "book_status" DEFAULT 'DRAFT' NOT NULL,
	"published_at" timestamp with time zone,
	"title" text NOT NULL,
	"description" text,
	"grade_level_id" uuid NOT NULL,
	"subject_id" uuid NOT NULL,
	"cover_ref" text,
	"file_asset_id" uuid,
	"sample_asset_id" uuid,
	"upload_asset_id" uuid,
	"page_count" integer,
	"sample_pages" integer DEFAULT 0 NOT NULL,
	"also_printed" boolean DEFAULT false NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_by_user_id" uuid NOT NULL,
	"deleted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "books_sample_pages" CHECK ("books"."sample_pages" between 0 and 20),
	CONSTRAINT "books_published_at" CHECK (("books"."status" = 'DRAFT') = ("books"."published_at" is null)),
	CONSTRAINT "books_published_has_file" CHECK ("books"."status" = 'DRAFT' or "books"."file_asset_id" is not null)
);
--> statement-breakpoint
ALTER TABLE "book_courses" ADD CONSTRAINT "book_courses_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "book_courses" ADD CONSTRAINT "book_courses_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "public"."books"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "book_courses" ADD CONSTRAINT "book_courses_course_id_courses_id_fk" FOREIGN KEY ("course_id") REFERENCES "public"."courses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "books" ADD CONSTRAINT "books_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "books" ADD CONSTRAINT "books_grade_level_id_grade_levels_id_fk" FOREIGN KEY ("grade_level_id") REFERENCES "public"."grade_levels"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "books" ADD CONSTRAINT "books_subject_id_subjects_id_fk" FOREIGN KEY ("subject_id") REFERENCES "public"."subjects"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "books" ADD CONSTRAINT "books_file_asset_id_media_assets_id_fk" FOREIGN KEY ("file_asset_id") REFERENCES "public"."media_assets"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "books" ADD CONSTRAINT "books_sample_asset_id_media_assets_id_fk" FOREIGN KEY ("sample_asset_id") REFERENCES "public"."media_assets"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "books" ADD CONSTRAINT "books_upload_asset_id_media_assets_id_fk" FOREIGN KEY ("upload_asset_id") REFERENCES "public"."media_assets"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "books" ADD CONSTRAINT "books_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "book_courses_course_id_index" ON "book_courses" USING btree ("course_id");--> statement-breakpoint
CREATE INDEX "books_by_workspace" ON "books" USING btree ("workspace_id","id" DESC NULLS LAST) WHERE "books"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "books_grade_level_id_index" ON "books" USING btree ("grade_level_id");--> statement-breakpoint
CREATE INDEX "books_subject_id_index" ON "books" USING btree ("subject_id");--> statement-breakpoint
CREATE INDEX "books_created_by_user_id_index" ON "books" USING btree ("created_by_user_id");--> statement-breakpoint

-- Hand-written (section 8.5): triggers, row-level security, checks and grants.
CREATE TRIGGER books_set_updated_at BEFORE UPDATE ON "books"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
ALTER TABLE "books" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "books" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "book_courses" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "book_courses" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "books_own_workspace" ON "books" FOR ALL TO edu_app
  USING ("workspace_id" = app_current_workspace_id())
  WITH CHECK ("workspace_id" = app_current_workspace_id());--> statement-breakpoint
CREATE POLICY "book_courses_own_workspace" ON "book_courses" FOR ALL TO edu_app
  USING ("workspace_id" = app_current_workspace_id())
  WITH CHECK ("workspace_id" = app_current_workspace_id());--> statement-breakpoint
CREATE POLICY "books_platform_admin" ON "books" FOR ALL TO edu_app
  USING (app_is_platform_admin()) WITH CHECK (app_is_platform_admin());--> statement-breakpoint
CREATE POLICY "book_courses_platform_admin" ON "book_courses" FOR ALL TO edu_app
  USING (app_is_platform_admin()) WITH CHECK (app_is_platform_admin());--> statement-breakpoint
ALTER TABLE "books" ADD CONSTRAINT "books_text_lengths" CHECK (
  char_length("title") BETWEEN 2 AND 120 AND char_length(coalesce("description", '')) <= 2000
);--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "books" TO edu_app;--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON "book_courses" TO edu_app;--> statement-breakpoint
-- The new "see books" permission (M1.6) goes to every role and member that could manage them.
UPDATE "workspace_roles" SET "permissions" = array_append("permissions", 'content.book.view')
  WHERE 'content.book.manage' = ANY("permissions") AND NOT 'content.book.view' = ANY("permissions");--> statement-breakpoint
UPDATE "workspace_members" SET "extra_permissions" = array_append("extra_permissions", 'content.book.view')
  WHERE 'content.book.manage' = ANY("extra_permissions") AND NOT 'content.book.view' = ANY("extra_permissions");
