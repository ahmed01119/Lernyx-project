CREATE TYPE "public"."payment_state" AS ENUM('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED');--> statement-breakpoint
CREATE TYPE "public"."payment_reject_reason" AS ENUM('AMOUNT_SHORT', 'UNCLEAR', 'NOT_RECEIVED', 'OTHER');--> statement-breakpoint
CREATE TYPE "public"."transfer_method" AS ENUM('INSTAPAY', 'VODAFONE_CASH');--> statement-breakpoint
CREATE TABLE "payment_requests" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"student_user_id" uuid NOT NULL,
	"kind" "product_kind" NOT NULL,
	"course_id" uuid,
	"book_id" uuid,
	"product_id" uuid NOT NULL,
	"price_piasters" integer NOT NULL,
	"access_kind" "access_kind" NOT NULL,
	"access_until" date,
	"access_days" integer,
	"transfer_account_id" uuid NOT NULL,
	"method" "transfer_method" NOT NULL,
	"paid_to" text NOT NULL,
	"sender" text NOT NULL,
	"reference" text NOT NULL,
	"image_ref" text NOT NULL,
	"image_bytes" integer NOT NULL,
	"image_marks" bit(24576) NOT NULL,
	"image_faint" bit(24576) NOT NULL,
	"state" "payment_state" DEFAULT 'PENDING' NOT NULL,
	"reject_reason" "payment_reject_reason",
	"review_note" text,
	"reviewed_by_user_id" uuid,
	"reviewed_at" timestamp with time zone,
	"grant_id" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payment_requests_target" CHECK (("payment_requests"."kind" = 'COURSE' and "payment_requests"."course_id" is not null and "payment_requests"."book_id" is null)
        or ("payment_requests"."kind" = 'BOOK' and "payment_requests"."book_id" is not null and "payment_requests"."course_id" is null)),
	CONSTRAINT "payment_requests_access" CHECK (("payment_requests"."access_kind" = 'UNTIL_DATE' and "payment_requests"."access_until" is not null and "payment_requests"."access_days" is null)
        or ("payment_requests"."access_kind" = 'DAYS' and "payment_requests"."access_days" between 1 and 1095 and "payment_requests"."access_until" is null)
        or ("payment_requests"."access_kind" = 'FOREVER' and "payment_requests"."access_until" is null and "payment_requests"."access_days" is null)),
	CONSTRAINT "payment_requests_state" CHECK (("payment_requests"."state" in ('APPROVED', 'REJECTED')) = ("payment_requests"."reviewed_at" is not null and "payment_requests"."reviewed_by_user_id" is not null)
        and ("payment_requests"."state" = 'APPROVED') = ("payment_requests"."grant_id" is not null)
        and ("payment_requests"."state" = 'REJECTED') = ("payment_requests"."reject_reason" is not null)),
	CONSTRAINT "payment_requests_texts" CHECK (char_length("payment_requests"."reference") between 6 and 40
        and char_length("payment_requests"."sender") between 3 and 80
        and char_length(coalesce("payment_requests"."review_note", '')) <= 300)
);
--> statement-breakpoint
CREATE TABLE "transfer_accounts" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"method" "transfer_method" NOT NULL,
	"account" text NOT NULL,
	"holder_name" text NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_by_user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "transfer_accounts_account" CHECK (char_length("transfer_accounts"."account") between 1 and 80),
	CONSTRAINT "transfer_accounts_holder" CHECK (char_length("transfer_accounts"."holder_name") between 1 and 80)
);
--> statement-breakpoint
ALTER TABLE "payment_requests" ADD CONSTRAINT "payment_requests_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_requests" ADD CONSTRAINT "payment_requests_student_user_id_users_id_fk" FOREIGN KEY ("student_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_requests" ADD CONSTRAINT "payment_requests_course_id_courses_id_fk" FOREIGN KEY ("course_id") REFERENCES "public"."courses"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_requests" ADD CONSTRAINT "payment_requests_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "public"."books"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_requests" ADD CONSTRAINT "payment_requests_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_requests" ADD CONSTRAINT "payment_requests_transfer_account_id_transfer_accounts_id_fk" FOREIGN KEY ("transfer_account_id") REFERENCES "public"."transfer_accounts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_requests" ADD CONSTRAINT "payment_requests_reviewed_by_user_id_users_id_fk" FOREIGN KEY ("reviewed_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_requests" ADD CONSTRAINT "payment_requests_grant_id_access_grants_id_fk" FOREIGN KEY ("grant_id") REFERENCES "public"."access_grants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transfer_accounts" ADD CONSTRAINT "transfer_accounts_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transfer_accounts" ADD CONSTRAINT "transfer_accounts_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "payment_requests_by_state" ON "payment_requests" USING btree ("workspace_id","state","id");--> statement-breakpoint
CREATE INDEX "payment_requests_by_student" ON "payment_requests" USING btree ("student_user_id","id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "payment_requests_by_reference" ON "payment_requests" USING btree ("workspace_id","reference");--> statement-breakpoint
CREATE UNIQUE INDEX "payment_requests_reference_once" ON "payment_requests" USING btree ("workspace_id","reference") WHERE "payment_requests"."state" = 'APPROVED';--> statement-breakpoint
CREATE UNIQUE INDEX "payment_requests_one_pending_course" ON "payment_requests" USING btree ("student_user_id","course_id") WHERE "payment_requests"."state" = 'PENDING' and "payment_requests"."course_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "payment_requests_one_pending_book" ON "payment_requests" USING btree ("student_user_id","book_id") WHERE "payment_requests"."state" = 'PENDING' and "payment_requests"."book_id" is not null;--> statement-breakpoint
CREATE INDEX "payment_requests_course_id_index" ON "payment_requests" USING btree ("course_id");--> statement-breakpoint
CREATE INDEX "payment_requests_book_id_index" ON "payment_requests" USING btree ("book_id");--> statement-breakpoint
CREATE INDEX "payment_requests_product_id_index" ON "payment_requests" USING btree ("product_id");--> statement-breakpoint
CREATE INDEX "payment_requests_transfer_account_id_index" ON "payment_requests" USING btree ("transfer_account_id");--> statement-breakpoint
CREATE INDEX "payment_requests_reviewed_by_user_id_index" ON "payment_requests" USING btree ("reviewed_by_user_id");--> statement-breakpoint
CREATE INDEX "payment_requests_grant_id_index" ON "payment_requests" USING btree ("grant_id");--> statement-breakpoint
CREATE UNIQUE INDEX "transfer_accounts_once" ON "transfer_accounts" USING btree ("workspace_id","method","account");--> statement-breakpoint
CREATE INDEX "transfer_accounts_created_by_user_id_index" ON "transfer_accounts" USING btree ("created_by_user_id");--> statement-breakpoint
-- Hand-written (section 8.5): triggers, row-level security and grants.
CREATE TRIGGER transfer_accounts_set_updated_at BEFORE UPDATE ON "transfer_accounts"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
CREATE TRIGGER payment_requests_set_updated_at BEFORE UPDATE ON "payment_requests"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
ALTER TABLE "transfer_accounts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "transfer_accounts" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "payment_requests" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "payment_requests" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "transfer_accounts_own_workspace" ON "transfer_accounts" FOR ALL TO edu_app
  USING ("workspace_id" = app_current_workspace_id())
  WITH CHECK ("workspace_id" = app_current_workspace_id());--> statement-breakpoint
CREATE POLICY "transfer_accounts_platform_admin" ON "transfer_accounts" FOR ALL TO edu_app
  USING (app_is_platform_admin()) WITH CHECK (app_is_platform_admin());--> statement-breakpoint
CREATE POLICY "payment_requests_own_workspace" ON "payment_requests" FOR ALL TO edu_app
  USING ("workspace_id" = app_current_workspace_id())
  WITH CHECK ("workspace_id" = app_current_workspace_id());--> statement-breakpoint
CREATE POLICY "payment_requests_platform_admin" ON "payment_requests" FOR ALL TO edu_app
  USING (app_is_platform_admin()) WITH CHECK (app_is_platform_admin());--> statement-breakpoint
-- A student reads their own payments across teachers. Reading only: writing stays in the workspace.
CREATE POLICY "payment_requests_own_user" ON "payment_requests" FOR SELECT TO edu_app
  USING ("student_user_id" = app_current_user_id());--> statement-breakpoint
-- Accounts are closed and payments answered; neither is ever deleted.
GRANT SELECT, INSERT, UPDATE ON "transfer_accounts" TO edu_app;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "payment_requests" TO edu_app;
