CREATE TYPE "public"."access_kind" AS ENUM('UNTIL_DATE', 'DAYS', 'FOREVER');--> statement-breakpoint
CREATE TYPE "public"."product_kind" AS ENUM('COURSE', 'BOOK');--> statement-breakpoint
CREATE TABLE "products" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"kind" "product_kind" NOT NULL,
	"course_id" uuid,
	"book_id" uuid,
	"price_piasters" integer NOT NULL,
	"access_kind" "access_kind" NOT NULL,
	"access_until" date,
	"access_days" integer,
	"on_sale" boolean DEFAULT true NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_by_user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "products_target" CHECK (("products"."kind" = 'COURSE' and "products"."course_id" is not null and "products"."book_id" is null)
        or ("products"."kind" = 'BOOK' and "products"."book_id" is not null and "products"."course_id" is null)),
	CONSTRAINT "products_price" CHECK ("products"."price_piasters" between 100 and 10000000),
	CONSTRAINT "products_access" CHECK (("products"."access_kind" = 'UNTIL_DATE' and "products"."access_until" is not null and "products"."access_days" is null)
        or ("products"."access_kind" = 'DAYS' and "products"."access_days" between 1 and 1095 and "products"."access_until" is null)
        or ("products"."access_kind" = 'FOREVER' and "products"."access_until" is null and "products"."access_days" is null))
);
--> statement-breakpoint
ALTER TABLE "products" ADD CONSTRAINT "products_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "products" ADD CONSTRAINT "products_course_id_courses_id_fk" FOREIGN KEY ("course_id") REFERENCES "public"."courses"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "products" ADD CONSTRAINT "products_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "public"."books"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "products" ADD CONSTRAINT "products_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "products_one_per_course" ON "products" USING btree ("course_id") WHERE "products"."course_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "products_one_per_book" ON "products" USING btree ("book_id") WHERE "products"."book_id" is not null;--> statement-breakpoint
CREATE INDEX "products_workspace_id_index" ON "products" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "products_created_by_user_id_index" ON "products" USING btree ("created_by_user_id");--> statement-breakpoint

-- Hand-written (section 8.5): trigger, row-level security and grants.
CREATE TRIGGER products_set_updated_at BEFORE UPDATE ON "products"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
ALTER TABLE "products" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "products" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "products_own_workspace" ON "products" FOR ALL TO edu_app
  USING ("workspace_id" = app_current_workspace_id())
  WITH CHECK ("workspace_id" = app_current_workspace_id());--> statement-breakpoint
CREATE POLICY "products_platform_admin" ON "products" FOR ALL TO edu_app
  USING (app_is_platform_admin()) WITH CHECK (app_is_platform_admin());--> statement-breakpoint
-- Prices are never deleted: a removed price keeps its row for the sales made at it.
GRANT SELECT, INSERT, UPDATE ON "products" TO edu_app;
