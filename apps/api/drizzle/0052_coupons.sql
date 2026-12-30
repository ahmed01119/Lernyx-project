CREATE TYPE "public"."coupon_issue" AS ENUM('CLOSED', 'EXPIRED', 'USED_UP', 'ALREADY_USED');--> statement-breakpoint
CREATE TYPE "public"."coupon_kind" AS ENUM('PERCENT', 'AMOUNT');--> statement-breakpoint
CREATE TABLE "coupons" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"code" text NOT NULL,
	"kind" "coupon_kind" NOT NULL,
	"percent" integer,
	"amount_piasters" integer,
	"course_id" uuid,
	"book_id" uuid,
	"once_per_student" boolean NOT NULL,
	"max_uses" integer,
	"expires_on" date,
	"active" boolean DEFAULT true NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_by_user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "coupons_code_form" CHECK ("coupons"."code" ~ '^[A-Z0-9]{3,20}$'),
	CONSTRAINT "coupons_discount" CHECK (("coupons"."kind" = 'PERCENT' and "coupons"."percent" is not null and "coupons"."percent" between 1 and 99 and "coupons"."amount_piasters" is null)
        or ("coupons"."kind" = 'AMOUNT' and "coupons"."amount_piasters" is not null and "coupons"."amount_piasters" between 100 and 10000000 and "coupons"."percent" is null)),
	CONSTRAINT "coupons_target" CHECK ("coupons"."course_id" is null or "coupons"."book_id" is null),
	CONSTRAINT "coupons_max_uses" CHECK ("coupons"."max_uses" between 1 and 100000)
);
--> statement-breakpoint
ALTER TABLE "payment_requests" ADD COLUMN "coupon_id" uuid;--> statement-breakpoint
ALTER TABLE "payment_requests" ADD COLUMN "coupon_code" text;--> statement-breakpoint
ALTER TABLE "payment_requests" ADD COLUMN "discount_piasters" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "payment_requests" ADD COLUMN "coupon_issue" "coupon_issue";--> statement-breakpoint
ALTER TABLE "coupons" ADD CONSTRAINT "coupons_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "coupons" ADD CONSTRAINT "coupons_course_id_courses_id_fk" FOREIGN KEY ("course_id") REFERENCES "public"."courses"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "coupons" ADD CONSTRAINT "coupons_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "public"."books"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "coupons" ADD CONSTRAINT "coupons_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "coupons_code" ON "coupons" USING btree ("workspace_id","code");--> statement-breakpoint
CREATE INDEX "coupons_course_id_index" ON "coupons" USING btree ("course_id");--> statement-breakpoint
CREATE INDEX "coupons_book_id_index" ON "coupons" USING btree ("book_id");--> statement-breakpoint
CREATE INDEX "coupons_created_by_user_id_index" ON "coupons" USING btree ("created_by_user_id");--> statement-breakpoint
ALTER TABLE "payment_requests" ADD CONSTRAINT "payment_requests_coupon_id_coupons_id_fk" FOREIGN KEY ("coupon_id") REFERENCES "public"."coupons"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "payment_requests_coupon_id_index" ON "payment_requests" USING btree ("coupon_id");--> statement-breakpoint
ALTER TABLE "payment_requests" ADD CONSTRAINT "payment_requests_coupon" CHECK (("payment_requests"."coupon_id" is null) = ("payment_requests"."coupon_code" is null)
        and ("payment_requests"."coupon_id" is null) = ("payment_requests"."discount_piasters" = 0)
        and "payment_requests"."discount_piasters" >= 0
        and ("payment_requests"."coupon_issue" is null or "payment_requests"."coupon_id" is not null));--> statement-breakpoint
CREATE TRIGGER coupons_set_updated_at BEFORE UPDATE ON "coupons"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
ALTER TABLE "coupons" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "coupons" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "coupons_own_workspace" ON "coupons" FOR ALL TO edu_app
  USING ("workspace_id" = app_current_workspace_id())
  WITH CHECK ("workspace_id" = app_current_workspace_id());--> statement-breakpoint
CREATE POLICY "coupons_platform_admin" ON "coupons" FOR ALL TO edu_app
  USING (app_is_platform_admin()) WITH CHECK (app_is_platform_admin());--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "coupons" TO edu_app;
