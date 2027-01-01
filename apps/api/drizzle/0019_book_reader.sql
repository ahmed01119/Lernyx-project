CREATE TABLE "book_bundles" (
	"media_asset_id" uuid PRIMARY KEY NOT NULL,
	"workspace_id" uuid NOT NULL,
	"ref" text NOT NULL,
	"pages" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "reading_progress" (
	"user_id" uuid NOT NULL,
	"book_id" uuid NOT NULL,
	"workspace_id" uuid NOT NULL,
	"page" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "reading_progress_user_id_book_id_pk" PRIMARY KEY("user_id","book_id"),
	CONSTRAINT "reading_progress_page" CHECK ("reading_progress"."page" >= 1)
);
--> statement-breakpoint
ALTER TABLE "book_bundles" ADD CONSTRAINT "book_bundles_media_asset_id_media_assets_id_fk" FOREIGN KEY ("media_asset_id") REFERENCES "public"."media_assets"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "book_bundles" ADD CONSTRAINT "book_bundles_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reading_progress" ADD CONSTRAINT "reading_progress_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reading_progress" ADD CONSTRAINT "reading_progress_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "public"."books"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reading_progress" ADD CONSTRAINT "reading_progress_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "book_bundles_workspace_id_index" ON "book_bundles" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "reading_progress_book_id_index" ON "reading_progress" USING btree ("book_id");--> statement-breakpoint
CREATE INDEX "reading_progress_workspace_id_index" ON "reading_progress" USING btree ("workspace_id");--> statement-breakpoint

-- Hand-written (section 8.5): trigger, row-level security and grants.
CREATE TRIGGER reading_progress_set_updated_at BEFORE UPDATE ON "reading_progress"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
ALTER TABLE "book_bundles" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "book_bundles" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "reading_progress" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "reading_progress" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "book_bundles_own_workspace" ON "book_bundles" FOR ALL TO edu_app
  USING ("workspace_id" = app_current_workspace_id())
  WITH CHECK ("workspace_id" = app_current_workspace_id());--> statement-breakpoint
CREATE POLICY "reading_progress_own_workspace" ON "reading_progress" FOR ALL TO edu_app
  USING ("workspace_id" = app_current_workspace_id())
  WITH CHECK ("workspace_id" = app_current_workspace_id());--> statement-breakpoint
CREATE POLICY "book_bundles_platform_admin" ON "book_bundles" FOR ALL TO edu_app
  USING (app_is_platform_admin()) WITH CHECK (app_is_platform_admin());--> statement-breakpoint
CREATE POLICY "reading_progress_platform_admin" ON "reading_progress" FOR ALL TO edu_app
  USING (app_is_platform_admin()) WITH CHECK (app_is_platform_admin());--> statement-breakpoint
-- A bundle goes away with the file it was made from.
GRANT SELECT, INSERT, DELETE ON "book_bundles" TO edu_app;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "reading_progress" TO edu_app;
