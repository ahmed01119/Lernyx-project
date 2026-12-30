CREATE TABLE "referral_codes" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"student_user_id" uuid NOT NULL,
	"code" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "referral_codes_form" CHECK ("referral_codes"."code" ~ '^[A-Z0-9]{8}$')
);
--> statement-breakpoint
CREATE TABLE "referral_programs" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"active" boolean NOT NULL,
	"kind" "coupon_kind" NOT NULL,
	"percent" integer,
	"amount_piasters" integer,
	"coupon_days" integer NOT NULL,
	"max_rewards" integer,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "referral_programs_discount" CHECK (("referral_programs"."kind" = 'PERCENT' and "referral_programs"."percent" is not null and "referral_programs"."percent" between 1 and 99 and "referral_programs"."amount_piasters" is null)
    or ("referral_programs"."kind" = 'AMOUNT' and "referral_programs"."amount_piasters" is not null and "referral_programs"."amount_piasters" between 100 and 10000000 and "referral_programs"."percent" is null)),
	CONSTRAINT "referral_programs_limits" CHECK ("referral_programs"."coupon_days" between 7 and 365 and ("referral_programs"."max_rewards" is null or "referral_programs"."max_rewards" between 1 and 1000))
);
--> statement-breakpoint
CREATE TABLE "referrals" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"inviter_user_id" uuid NOT NULL,
	"friend_user_id" uuid NOT NULL,
	"kind" "coupon_kind" NOT NULL,
	"percent" integer,
	"amount_piasters" integer,
	"coupon_days" integer NOT NULL,
	"payment_id" uuid,
	"coupon_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "referrals_discount" CHECK (("referrals"."kind" = 'PERCENT' and "referrals"."percent" is not null and "referrals"."percent" between 1 and 99 and "referrals"."amount_piasters" is null)
    or ("referrals"."kind" = 'AMOUNT' and "referrals"."amount_piasters" is not null and "referrals"."amount_piasters" between 100 and 10000000 and "referrals"."percent" is null)),
	CONSTRAINT "referrals_people" CHECK ("referrals"."inviter_user_id" <> "referrals"."friend_user_id"),
	CONSTRAINT "referrals_settled" CHECK ("referrals"."coupon_id" is null or "referrals"."payment_id" is not null)
);
--> statement-breakpoint
ALTER TABLE "coupons" ADD COLUMN "owner_user_id" uuid;--> statement-breakpoint
ALTER TABLE "referral_codes" ADD CONSTRAINT "referral_codes_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "referral_codes" ADD CONSTRAINT "referral_codes_student_user_id_users_id_fk" FOREIGN KEY ("student_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "referral_programs" ADD CONSTRAINT "referral_programs_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "referrals" ADD CONSTRAINT "referrals_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "referrals" ADD CONSTRAINT "referrals_inviter_user_id_users_id_fk" FOREIGN KEY ("inviter_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "referrals" ADD CONSTRAINT "referrals_friend_user_id_users_id_fk" FOREIGN KEY ("friend_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "referrals" ADD CONSTRAINT "referrals_payment_id_payment_requests_id_fk" FOREIGN KEY ("payment_id") REFERENCES "public"."payment_requests"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "referrals" ADD CONSTRAINT "referrals_coupon_id_coupons_id_fk" FOREIGN KEY ("coupon_id") REFERENCES "public"."coupons"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "referral_codes_one" ON "referral_codes" USING btree ("workspace_id","student_user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "referral_codes_code" ON "referral_codes" USING btree ("workspace_id","code");--> statement-breakpoint
CREATE INDEX "referral_codes_student_user_id_index" ON "referral_codes" USING btree ("student_user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "referral_programs_one" ON "referral_programs" USING btree ("workspace_id");--> statement-breakpoint
CREATE UNIQUE INDEX "referrals_one_per_friend" ON "referrals" USING btree ("workspace_id","friend_user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "referrals_coupon" ON "referrals" USING btree ("coupon_id");--> statement-breakpoint
CREATE INDEX "referrals_workspace_id_inviter_user_id_index" ON "referrals" USING btree ("workspace_id","inviter_user_id");--> statement-breakpoint
CREATE INDEX "referrals_inviter_user_id_index" ON "referrals" USING btree ("inviter_user_id");--> statement-breakpoint
CREATE INDEX "referrals_friend_user_id_index" ON "referrals" USING btree ("friend_user_id");--> statement-breakpoint
CREATE INDEX "referrals_payment_id_index" ON "referrals" USING btree ("payment_id");--> statement-breakpoint
ALTER TABLE "coupons" ADD CONSTRAINT "coupons_owner_user_id_users_id_fk" FOREIGN KEY ("owner_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "coupons_owner_user_id_index" ON "coupons" USING btree ("owner_user_id");--> statement-breakpoint
CREATE TRIGGER referral_programs_set_updated_at BEFORE UPDATE ON "referral_programs"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
ALTER TABLE "referral_programs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "referral_programs" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "referral_programs_own_workspace" ON "referral_programs" FOR ALL TO edu_app
  USING ("workspace_id" = app_current_workspace_id())
  WITH CHECK ("workspace_id" = app_current_workspace_id());--> statement-breakpoint
CREATE POLICY "referral_programs_platform_admin" ON "referral_programs" FOR ALL TO edu_app
  USING (app_is_platform_admin()) WITH CHECK (app_is_platform_admin());--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "referral_programs" TO edu_app;--> statement-breakpoint
CREATE TRIGGER referral_codes_set_updated_at BEFORE UPDATE ON "referral_codes"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
ALTER TABLE "referral_codes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "referral_codes" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "referral_codes_own_workspace" ON "referral_codes" FOR ALL TO edu_app
  USING ("workspace_id" = app_current_workspace_id())
  WITH CHECK ("workspace_id" = app_current_workspace_id());--> statement-breakpoint
CREATE POLICY "referral_codes_platform_admin" ON "referral_codes" FOR ALL TO edu_app
  USING (app_is_platform_admin()) WITH CHECK (app_is_platform_admin());--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "referral_codes" TO edu_app;--> statement-breakpoint
CREATE TRIGGER referrals_set_updated_at BEFORE UPDATE ON "referrals"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
ALTER TABLE "referrals" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "referrals" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "referrals_own_workspace" ON "referrals" FOR ALL TO edu_app
  USING ("workspace_id" = app_current_workspace_id())
  WITH CHECK ("workspace_id" = app_current_workspace_id());--> statement-breakpoint
CREATE POLICY "referrals_platform_admin" ON "referrals" FOR ALL TO edu_app
  USING (app_is_platform_admin()) WITH CHECK (app_is_platform_admin());--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "referrals" TO edu_app;
