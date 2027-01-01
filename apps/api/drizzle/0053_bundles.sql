CREATE TYPE "public"."sale_kind" AS ENUM('COURSE', 'BOOK', 'BUNDLE');--> statement-breakpoint
CREATE TABLE "bundle_items" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"bundle_id" uuid NOT NULL,
	"course_id" uuid,
	"book_id" uuid,
	"position" integer NOT NULL,
	CONSTRAINT "bundle_items_target" CHECK (num_nonnulls("bundle_items"."course_id", "bundle_items"."book_id") = 1)
);
--> statement-breakpoint
CREATE TABLE "bundles" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"title" text NOT NULL,
	"description" text,
	"version" integer DEFAULT 1 NOT NULL,
	"created_by_user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bundles_texts" CHECK (char_length("bundles"."title") between 3 and 120
        and char_length(coalesce("bundles"."description", '')) <= 1000)
);
--> statement-breakpoint
CREATE TABLE "payment_request_items" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"payment_id" uuid NOT NULL,
	"course_id" uuid,
	"book_id" uuid,
	"grant_id" uuid,
	CONSTRAINT "payment_request_items_target" CHECK (num_nonnulls("payment_request_items"."course_id", "payment_request_items"."book_id") = 1)
);
--> statement-breakpoint
ALTER TABLE "coupons" DROP CONSTRAINT "coupons_target";--> statement-breakpoint
ALTER TABLE "payment_requests" DROP CONSTRAINT "payment_requests_target";--> statement-breakpoint
ALTER TABLE "payment_requests" DROP CONSTRAINT "payment_requests_state";--> statement-breakpoint
ALTER TABLE "products" DROP CONSTRAINT "products_target";--> statement-breakpoint
ALTER TABLE "payment_requests" ALTER COLUMN "kind" SET DATA TYPE "public"."sale_kind" USING "kind"::text::"public"."sale_kind";--> statement-breakpoint
ALTER TABLE "products" ALTER COLUMN "kind" SET DATA TYPE "public"."sale_kind" USING "kind"::text::"public"."sale_kind";--> statement-breakpoint
ALTER TABLE "coupons" ADD COLUMN "bundle_id" uuid;--> statement-breakpoint
ALTER TABLE "payment_requests" ADD COLUMN "bundle_id" uuid;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "bundle_id" uuid;--> statement-breakpoint
ALTER TABLE "bundle_items" ADD CONSTRAINT "bundle_items_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bundle_items" ADD CONSTRAINT "bundle_items_bundle_id_bundles_id_fk" FOREIGN KEY ("bundle_id") REFERENCES "public"."bundles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bundle_items" ADD CONSTRAINT "bundle_items_course_id_courses_id_fk" FOREIGN KEY ("course_id") REFERENCES "public"."courses"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bundle_items" ADD CONSTRAINT "bundle_items_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "public"."books"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bundles" ADD CONSTRAINT "bundles_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bundles" ADD CONSTRAINT "bundles_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_request_items" ADD CONSTRAINT "payment_request_items_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_request_items" ADD CONSTRAINT "payment_request_items_payment_id_payment_requests_id_fk" FOREIGN KEY ("payment_id") REFERENCES "public"."payment_requests"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_request_items" ADD CONSTRAINT "payment_request_items_course_id_courses_id_fk" FOREIGN KEY ("course_id") REFERENCES "public"."courses"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_request_items" ADD CONSTRAINT "payment_request_items_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "public"."books"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_request_items" ADD CONSTRAINT "payment_request_items_grant_id_access_grants_id_fk" FOREIGN KEY ("grant_id") REFERENCES "public"."access_grants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "bundle_items_workspace_id_index" ON "bundle_items" USING btree ("workspace_id");--> statement-breakpoint
CREATE UNIQUE INDEX "bundle_items_course" ON "bundle_items" USING btree ("bundle_id","course_id");--> statement-breakpoint
CREATE UNIQUE INDEX "bundle_items_book" ON "bundle_items" USING btree ("bundle_id","book_id");--> statement-breakpoint
CREATE INDEX "bundle_items_course_id_index" ON "bundle_items" USING btree ("course_id");--> statement-breakpoint
CREATE INDEX "bundle_items_book_id_index" ON "bundle_items" USING btree ("book_id");--> statement-breakpoint
CREATE INDEX "bundles_workspace_id_index" ON "bundles" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "bundles_created_by_user_id_index" ON "bundles" USING btree ("created_by_user_id");--> statement-breakpoint
CREATE INDEX "payment_request_items_workspace_id_index" ON "payment_request_items" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "payment_request_items_payment_id_index" ON "payment_request_items" USING btree ("payment_id");--> statement-breakpoint
CREATE INDEX "payment_request_items_course_id_index" ON "payment_request_items" USING btree ("course_id");--> statement-breakpoint
CREATE INDEX "payment_request_items_book_id_index" ON "payment_request_items" USING btree ("book_id");--> statement-breakpoint
CREATE INDEX "payment_request_items_grant_id_index" ON "payment_request_items" USING btree ("grant_id");--> statement-breakpoint
ALTER TABLE "coupons" ADD CONSTRAINT "coupons_bundle_id_bundles_id_fk" FOREIGN KEY ("bundle_id") REFERENCES "public"."bundles"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_requests" ADD CONSTRAINT "payment_requests_bundle_id_bundles_id_fk" FOREIGN KEY ("bundle_id") REFERENCES "public"."bundles"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "products" ADD CONSTRAINT "products_bundle_id_bundles_id_fk" FOREIGN KEY ("bundle_id") REFERENCES "public"."bundles"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "coupons_bundle_id_index" ON "coupons" USING btree ("bundle_id");--> statement-breakpoint
CREATE UNIQUE INDEX "payment_requests_one_pending_bundle" ON "payment_requests" USING btree ("student_user_id","bundle_id") WHERE "payment_requests"."state" = 'PENDING' and "payment_requests"."bundle_id" is not null;--> statement-breakpoint
CREATE INDEX "payment_requests_bundle_id_index" ON "payment_requests" USING btree ("bundle_id");--> statement-breakpoint
CREATE UNIQUE INDEX "products_one_per_bundle" ON "products" USING btree ("bundle_id") WHERE "products"."bundle_id" is not null;--> statement-breakpoint
ALTER TABLE "coupons" ADD CONSTRAINT "coupons_target" CHECK (num_nonnulls("coupons"."course_id", "coupons"."book_id", "coupons"."bundle_id") <= 1);--> statement-breakpoint
ALTER TABLE "payment_requests" ADD CONSTRAINT "payment_requests_target" CHECK (num_nonnulls("payment_requests"."course_id", "payment_requests"."book_id", "payment_requests"."bundle_id") = 1
        and ("payment_requests"."kind" = 'COURSE') = ("payment_requests"."course_id" is not null)
        and ("payment_requests"."kind" = 'BOOK') = ("payment_requests"."book_id" is not null));--> statement-breakpoint
ALTER TABLE "payment_requests" ADD CONSTRAINT "payment_requests_state" CHECK (("payment_requests"."state" in ('APPROVED', 'REJECTED')) = ("payment_requests"."reviewed_at" is not null and "payment_requests"."reviewed_by_user_id" is not null)
        and ("payment_requests"."state" = 'APPROVED' and "payment_requests"."bundle_id" is null) = ("payment_requests"."grant_id" is not null)
        and ("payment_requests"."state" = 'REJECTED') = ("payment_requests"."reject_reason" is not null));--> statement-breakpoint
ALTER TABLE "products" ADD CONSTRAINT "products_target" CHECK (num_nonnulls("products"."course_id", "products"."book_id", "products"."bundle_id") = 1
        and ("products"."kind" = 'COURSE') = ("products"."course_id" is not null)
        and ("products"."kind" = 'BOOK') = ("products"."book_id" is not null));--> statement-breakpoint
CREATE TRIGGER bundles_set_updated_at BEFORE UPDATE ON "bundles"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
ALTER TABLE "bundles" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "bundles" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "bundles_own_workspace" ON "bundles" FOR ALL TO edu_app
  USING ("workspace_id" = app_current_workspace_id())
  WITH CHECK ("workspace_id" = app_current_workspace_id());--> statement-breakpoint
CREATE POLICY "bundles_platform_admin" ON "bundles" FOR ALL TO edu_app
  USING (app_is_platform_admin()) WITH CHECK (app_is_platform_admin());--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "bundles" TO edu_app;--> statement-breakpoint
ALTER TABLE "bundle_items" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "bundle_items" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "bundle_items_own_workspace" ON "bundle_items" FOR ALL TO edu_app
  USING ("workspace_id" = app_current_workspace_id())
  WITH CHECK ("workspace_id" = app_current_workspace_id());--> statement-breakpoint
CREATE POLICY "bundle_items_platform_admin" ON "bundle_items" FOR ALL TO edu_app
  USING (app_is_platform_admin()) WITH CHECK (app_is_platform_admin());--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "bundle_items" TO edu_app;--> statement-breakpoint
ALTER TABLE "payment_request_items" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "payment_request_items" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "payment_request_items_own_workspace" ON "payment_request_items" FOR ALL TO edu_app
  USING ("workspace_id" = app_current_workspace_id())
  WITH CHECK ("workspace_id" = app_current_workspace_id());--> statement-breakpoint
CREATE POLICY "payment_request_items_platform_admin" ON "payment_request_items" FOR ALL TO edu_app
  USING (app_is_platform_admin()) WITH CHECK (app_is_platform_admin());--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "payment_request_items" TO edu_app;
