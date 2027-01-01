CREATE TYPE "public"."access_code_state" AS ENUM('AVAILABLE', 'REDEEMED', 'DISABLED');--> statement-breakpoint
CREATE TABLE "access_code_batches" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"kind" "product_kind" NOT NULL,
	"course_id" uuid,
	"book_id" uuid,
	"product_id" uuid,
	"label" text NOT NULL,
	"access_kind" "access_kind" NOT NULL,
	"access_until" date,
	"access_days" integer,
	"redeem_by" date,
	"count" integer NOT NULL,
	"created_by_user_id" uuid NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "access_code_batches_target" CHECK (("access_code_batches"."kind" = 'COURSE' and "access_code_batches"."course_id" is not null and "access_code_batches"."book_id" is null)
        or ("access_code_batches"."kind" = 'BOOK' and "access_code_batches"."book_id" is not null and "access_code_batches"."course_id" is null)),
	CONSTRAINT "access_code_batches_access" CHECK (("access_code_batches"."access_kind" = 'UNTIL_DATE' and "access_code_batches"."access_until" is not null and "access_code_batches"."access_days" is null)
        or ("access_code_batches"."access_kind" = 'DAYS' and "access_code_batches"."access_days" between 1 and 1095 and "access_code_batches"."access_until" is null)
        or ("access_code_batches"."access_kind" = 'FOREVER' and "access_code_batches"."access_until" is null and "access_code_batches"."access_days" is null)),
	CONSTRAINT "access_code_batches_count" CHECK ("access_code_batches"."count" between 1 and 500),
	CONSTRAINT "access_code_batches_label" CHECK (char_length("access_code_batches"."label") between 1 and 80)
);
--> statement-breakpoint
CREATE TABLE "access_codes" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"batch_id" uuid NOT NULL,
	"code_hash" text NOT NULL,
	"code_sealed" text NOT NULL,
	"tail" text NOT NULL,
	"state" "access_code_state" DEFAULT 'AVAILABLE' NOT NULL,
	"redeemed_by_user_id" uuid,
	"redeemed_at" timestamp with time zone,
	"grant_id" uuid,
	"disabled_at" timestamp with time zone,
	"disabled_by_user_id" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "access_codes_tail" CHECK (char_length("access_codes"."tail") = 4),
	CONSTRAINT "access_codes_state" CHECK (("access_codes"."state" = 'REDEEMED') = ("access_codes"."redeemed_at" is not null and "access_codes"."redeemed_by_user_id" is not null)
        and ("access_codes"."state" = 'DISABLED') = ("access_codes"."disabled_at" is not null))
);
--> statement-breakpoint
ALTER TABLE "access_code_batches" ADD CONSTRAINT "access_code_batches_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "access_code_batches" ADD CONSTRAINT "access_code_batches_course_id_courses_id_fk" FOREIGN KEY ("course_id") REFERENCES "public"."courses"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "access_code_batches" ADD CONSTRAINT "access_code_batches_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "public"."books"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "access_code_batches" ADD CONSTRAINT "access_code_batches_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "access_code_batches" ADD CONSTRAINT "access_code_batches_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "access_codes" ADD CONSTRAINT "access_codes_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "access_codes" ADD CONSTRAINT "access_codes_batch_id_access_code_batches_id_fk" FOREIGN KEY ("batch_id") REFERENCES "public"."access_code_batches"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "access_codes" ADD CONSTRAINT "access_codes_redeemed_by_user_id_users_id_fk" FOREIGN KEY ("redeemed_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "access_codes" ADD CONSTRAINT "access_codes_grant_id_access_grants_id_fk" FOREIGN KEY ("grant_id") REFERENCES "public"."access_grants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "access_codes" ADD CONSTRAINT "access_codes_disabled_by_user_id_users_id_fk" FOREIGN KEY ("disabled_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "access_code_batches_by_workspace" ON "access_code_batches" USING btree ("workspace_id","id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "access_code_batches_course_id_index" ON "access_code_batches" USING btree ("course_id");--> statement-breakpoint
CREATE INDEX "access_code_batches_book_id_index" ON "access_code_batches" USING btree ("book_id");--> statement-breakpoint
CREATE INDEX "access_code_batches_product_id_index" ON "access_code_batches" USING btree ("product_id");--> statement-breakpoint
CREATE INDEX "access_code_batches_created_by_user_id_index" ON "access_code_batches" USING btree ("created_by_user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "access_codes_hash" ON "access_codes" USING btree ("code_hash");--> statement-breakpoint
CREATE INDEX "access_codes_by_batch" ON "access_codes" USING btree ("batch_id","id");--> statement-breakpoint
CREATE INDEX "access_codes_workspace_id_index" ON "access_codes" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "access_codes_redeemed_by_user_id_index" ON "access_codes" USING btree ("redeemed_by_user_id");--> statement-breakpoint
CREATE INDEX "access_codes_grant_id_index" ON "access_codes" USING btree ("grant_id");--> statement-breakpoint
CREATE INDEX "access_codes_disabled_by_user_id_index" ON "access_codes" USING btree ("disabled_by_user_id");
-- Hand-written (section 8.5): triggers, row-level security and grants.
CREATE TRIGGER access_code_batches_set_updated_at BEFORE UPDATE ON "access_code_batches"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
CREATE TRIGGER access_codes_set_updated_at BEFORE UPDATE ON "access_codes"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
ALTER TABLE "access_code_batches" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "access_code_batches" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "access_codes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "access_codes" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "access_code_batches_own_workspace" ON "access_code_batches" FOR ALL TO edu_app
  USING ("workspace_id" = app_current_workspace_id())
  WITH CHECK ("workspace_id" = app_current_workspace_id());--> statement-breakpoint
CREATE POLICY "access_code_batches_platform_admin" ON "access_code_batches" FOR ALL TO edu_app
  USING (app_is_platform_admin()) WITH CHECK (app_is_platform_admin());--> statement-breakpoint
CREATE POLICY "access_codes_own_workspace" ON "access_codes" FOR ALL TO edu_app
  USING ("workspace_id" = app_current_workspace_id())
  WITH CHECK ("workspace_id" = app_current_workspace_id());--> statement-breakpoint
CREATE POLICY "access_codes_platform_admin" ON "access_codes" FOR ALL TO edu_app
  USING (app_is_platform_admin()) WITH CHECK (app_is_platform_admin());--> statement-breakpoint
-- Batches and codes are never deleted: disabling keeps the row.
GRANT SELECT, INSERT, UPDATE ON "access_code_batches" TO edu_app;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "access_codes" TO edu_app;
