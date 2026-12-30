CREATE TABLE "book_editions" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"book_id" uuid NOT NULL,
	"number" integer NOT NULL,
	"label" text,
	"changes" text,
	"given_to_holders" boolean DEFAULT false NOT NULL,
	"file_asset_id" uuid,
	"page_count" integer,
	"released_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "book_editions_number" CHECK ("book_editions"."number" >= 1)
);
--> statement-breakpoint
ALTER TABLE "books" ADD COLUMN "edition" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "access_grants" ADD COLUMN "edition" integer;--> statement-breakpoint
ALTER TABLE "book_editions" ADD CONSTRAINT "book_editions_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "book_editions" ADD CONSTRAINT "book_editions_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "public"."books"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "book_editions" ADD CONSTRAINT "book_editions_file_asset_id_media_assets_id_fk" FOREIGN KEY ("file_asset_id") REFERENCES "public"."media_assets"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "book_editions_one" ON "book_editions" USING btree ("book_id","number");--> statement-breakpoint
CREATE INDEX "book_editions_workspace_id_index" ON "book_editions" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "book_editions_file_asset_id_index" ON "book_editions" USING btree ("file_asset_id");--> statement-breakpoint
-- Hand-written: every book has had one edition so far.
UPDATE "access_grants" SET "edition" = 1 WHERE "kind" = 'BOOK';--> statement-breakpoint
ALTER TABLE "access_grants" ADD CONSTRAINT "access_grants_edition" CHECK (("access_grants"."kind" = 'BOOK') = ("access_grants"."edition" is not null));--> statement-breakpoint

-- Hand-written (section 8.5): trigger, row-level security and grants.
CREATE TRIGGER book_editions_set_updated_at BEFORE UPDATE ON "book_editions"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
ALTER TABLE "book_editions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "book_editions" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "book_editions_own_workspace" ON "book_editions" FOR ALL TO edu_app
  USING ("workspace_id" = app_current_workspace_id())
  WITH CHECK ("workspace_id" = app_current_workspace_id());--> statement-breakpoint
CREATE POLICY "book_editions_platform_admin" ON "book_editions" FOR ALL TO edu_app
  USING (app_is_platform_admin()) WITH CHECK (app_is_platform_admin());--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "book_editions" TO edu_app;
