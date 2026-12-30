CREATE TYPE "public"."installment_plan_state" AS ENUM('ACTIVE', 'DONE', 'CANCELLED');--> statement-breakpoint
CREATE TABLE "installment_plan_items" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"plan_id" uuid NOT NULL,
	"course_id" uuid,
	"book_id" uuid,
	"ends_on" date,
	CONSTRAINT "installment_plan_items_target" CHECK (num_nonnulls("installment_plan_items"."course_id", "installment_plan_items"."book_id") = 1)
);
--> statement-breakpoint
CREATE TABLE "installment_plans" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"student_user_id" uuid NOT NULL,
	"kind" "sale_kind" NOT NULL,
	"course_id" uuid,
	"book_id" uuid,
	"bundle_id" uuid,
	"product_id" uuid NOT NULL,
	"total_piasters" integer NOT NULL,
	"access_kind" "access_kind" NOT NULL,
	"access_until" date,
	"access_days" integer,
	"state" "installment_plan_state" DEFAULT 'ACTIVE' NOT NULL,
	"closed_at" timestamp with time zone,
	"closed_by_user_id" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "installment_plans_target" CHECK (num_nonnulls("installment_plans"."course_id", "installment_plans"."book_id", "installment_plans"."bundle_id") = 1
        and ("installment_plans"."kind" = 'COURSE') = ("installment_plans"."course_id" is not null)
        and ("installment_plans"."kind" = 'BOOK') = ("installment_plans"."book_id" is not null)),
	CONSTRAINT "installment_plans_state" CHECK (("installment_plans"."state" = 'ACTIVE') = ("installment_plans"."closed_at" is null))
);
--> statement-breakpoint
CREATE TABLE "installments" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"plan_id" uuid NOT NULL,
	"no" integer NOT NULL,
	"amount_piasters" integer NOT NULL,
	"due_on" date NOT NULL,
	"paid_at" timestamp with time zone,
	CONSTRAINT "installments_amount" CHECK ("installments"."amount_piasters" >= 100 and "installments"."no" between 1 and 6)
);
--> statement-breakpoint
ALTER TABLE "payment_requests" ADD COLUMN "installment_plan_id" uuid;--> statement-breakpoint
ALTER TABLE "payment_requests" ADD COLUMN "installment_no" integer;--> statement-breakpoint
ALTER TABLE "payment_requests" ADD COLUMN "installment_count" integer;--> statement-breakpoint
ALTER TABLE "payment_requests" ADD COLUMN "installment_days" integer;--> statement-breakpoint
ALTER TABLE "payment_requests" ADD COLUMN "installment_total" integer;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "installment_count" integer;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "installment_days" integer;--> statement-breakpoint
ALTER TABLE "installment_plan_items" ADD CONSTRAINT "installment_plan_items_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "installment_plan_items" ADD CONSTRAINT "installment_plan_items_plan_id_installment_plans_id_fk" FOREIGN KEY ("plan_id") REFERENCES "public"."installment_plans"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "installment_plan_items" ADD CONSTRAINT "installment_plan_items_course_id_courses_id_fk" FOREIGN KEY ("course_id") REFERENCES "public"."courses"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "installment_plan_items" ADD CONSTRAINT "installment_plan_items_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "public"."books"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "installment_plans" ADD CONSTRAINT "installment_plans_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "installment_plans" ADD CONSTRAINT "installment_plans_student_user_id_users_id_fk" FOREIGN KEY ("student_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "installment_plans" ADD CONSTRAINT "installment_plans_course_id_courses_id_fk" FOREIGN KEY ("course_id") REFERENCES "public"."courses"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "installment_plans" ADD CONSTRAINT "installment_plans_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "public"."books"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "installment_plans" ADD CONSTRAINT "installment_plans_bundle_id_bundles_id_fk" FOREIGN KEY ("bundle_id") REFERENCES "public"."bundles"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "installment_plans" ADD CONSTRAINT "installment_plans_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "installment_plans" ADD CONSTRAINT "installment_plans_closed_by_user_id_users_id_fk" FOREIGN KEY ("closed_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "installments" ADD CONSTRAINT "installments_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "installments" ADD CONSTRAINT "installments_plan_id_installment_plans_id_fk" FOREIGN KEY ("plan_id") REFERENCES "public"."installment_plans"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "installment_plan_items_workspace_id_index" ON "installment_plan_items" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "installment_plan_items_plan_id_index" ON "installment_plan_items" USING btree ("plan_id");--> statement-breakpoint
CREATE INDEX "installment_plan_items_course_id_index" ON "installment_plan_items" USING btree ("course_id");--> statement-breakpoint
CREATE INDEX "installment_plan_items_book_id_index" ON "installment_plan_items" USING btree ("book_id");--> statement-breakpoint
CREATE INDEX "installment_plans_by_state" ON "installment_plans" USING btree ("workspace_id","state","id");--> statement-breakpoint
CREATE INDEX "installment_plans_by_student" ON "installment_plans" USING btree ("student_user_id","id");--> statement-breakpoint
CREATE UNIQUE INDEX "installment_plans_one_course" ON "installment_plans" USING btree ("student_user_id","course_id") WHERE "installment_plans"."state" = 'ACTIVE' and "installment_plans"."course_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "installment_plans_one_book" ON "installment_plans" USING btree ("student_user_id","book_id") WHERE "installment_plans"."state" = 'ACTIVE' and "installment_plans"."book_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "installment_plans_one_bundle" ON "installment_plans" USING btree ("student_user_id","bundle_id") WHERE "installment_plans"."state" = 'ACTIVE' and "installment_plans"."bundle_id" is not null;--> statement-breakpoint
CREATE INDEX "installment_plans_course_id_index" ON "installment_plans" USING btree ("course_id");--> statement-breakpoint
CREATE INDEX "installment_plans_book_id_index" ON "installment_plans" USING btree ("book_id");--> statement-breakpoint
CREATE INDEX "installment_plans_bundle_id_index" ON "installment_plans" USING btree ("bundle_id");--> statement-breakpoint
CREATE INDEX "installment_plans_product_id_index" ON "installment_plans" USING btree ("product_id");--> statement-breakpoint
CREATE INDEX "installment_plans_closed_by_user_id_index" ON "installment_plans" USING btree ("closed_by_user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "installments_once" ON "installments" USING btree ("plan_id","no");--> statement-breakpoint
CREATE INDEX "installments_workspace_id_index" ON "installments" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "installments_due" ON "installments" USING btree ("due_on") WHERE "installments"."paid_at" is null;--> statement-breakpoint
ALTER TABLE "payment_requests" ADD CONSTRAINT "payment_requests_installment_plan_id_installment_plans_id_fk" FOREIGN KEY ("installment_plan_id") REFERENCES "public"."installment_plans"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "payment_requests_installment_plan_id_index" ON "payment_requests" USING btree ("installment_plan_id");--> statement-breakpoint
ALTER TABLE "payment_requests" ADD CONSTRAINT "payment_requests_installment" CHECK (num_nonnulls("payment_requests"."installment_no", "payment_requests"."installment_count", "payment_requests"."installment_days", "payment_requests"."installment_total") in (0, 4)
        and ("payment_requests"."installment_plan_id" is null or "payment_requests"."installment_no" is not null)
        and ("payment_requests"."installment_no" is null or "payment_requests"."installment_no" between 1 and "payment_requests"."installment_count")
        and ("payment_requests"."installment_plan_id" is not null or coalesce("payment_requests"."installment_no", 1) = 1)
        and ("payment_requests"."installment_no" is null or "payment_requests"."coupon_id" is null));--> statement-breakpoint
ALTER TABLE "products" ADD CONSTRAINT "products_installments" CHECK (("products"."installment_count" is null) = ("products"."installment_days" is null)
        and ("products"."installment_count" is null or "products"."installment_count" between 2 and 6)
        and ("products"."installment_days" is null or "products"."installment_days" between 7 and 90));--> statement-breakpoint
CREATE TRIGGER installment_plans_set_updated_at BEFORE UPDATE ON "installment_plans"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
ALTER TABLE "installment_plans" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "installment_plans" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "installment_plans_own_workspace" ON "installment_plans" FOR ALL TO edu_app
  USING ("workspace_id" = app_current_workspace_id())
  WITH CHECK ("workspace_id" = app_current_workspace_id());--> statement-breakpoint
CREATE POLICY "installment_plans_platform_admin" ON "installment_plans" FOR ALL TO edu_app
  USING (app_is_platform_admin()) WITH CHECK (app_is_platform_admin());--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "installment_plans" TO edu_app;--> statement-breakpoint
ALTER TABLE "installment_plan_items" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "installment_plan_items" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "installment_plan_items_own_workspace" ON "installment_plan_items" FOR ALL TO edu_app
  USING ("workspace_id" = app_current_workspace_id())
  WITH CHECK ("workspace_id" = app_current_workspace_id());--> statement-breakpoint
CREATE POLICY "installment_plan_items_platform_admin" ON "installment_plan_items" FOR ALL TO edu_app
  USING (app_is_platform_admin()) WITH CHECK (app_is_platform_admin());--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "installment_plan_items" TO edu_app;--> statement-breakpoint
ALTER TABLE "installments" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "installments" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "installments_own_workspace" ON "installments" FOR ALL TO edu_app
  USING ("workspace_id" = app_current_workspace_id())
  WITH CHECK ("workspace_id" = app_current_workspace_id());--> statement-breakpoint
CREATE POLICY "installments_platform_admin" ON "installments" FOR ALL TO edu_app
  USING (app_is_platform_admin()) WITH CHECK (app_is_platform_admin());--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "installments" TO edu_app;--> statement-breakpoint
-- A student reads their own plans across teachers. Reading only: writing stays in the workspace.
CREATE POLICY "installment_plans_own_user" ON "installment_plans" FOR SELECT TO edu_app
  USING ("student_user_id" = app_current_user_id());
