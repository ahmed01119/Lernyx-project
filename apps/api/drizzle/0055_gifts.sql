ALTER TABLE "payment_requests" DROP CONSTRAINT "payment_requests_installment";--> statement-breakpoint
ALTER TABLE "payment_requests" DROP CONSTRAINT "payment_requests_state";--> statement-breakpoint
DROP INDEX "payment_requests_one_pending_course";--> statement-breakpoint
DROP INDEX "payment_requests_one_pending_book";--> statement-breakpoint
DROP INDEX "payment_requests_one_pending_bundle";--> statement-breakpoint
ALTER TABLE "access_codes" ALTER COLUMN "batch_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "access_codes" ADD COLUMN "gift_payment_id" uuid;--> statement-breakpoint
ALTER TABLE "payment_requests" ADD COLUMN "gift" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "giftable" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "access_codes" ADD CONSTRAINT "access_codes_gift_payment_id_payment_requests_id_fk" FOREIGN KEY ("gift_payment_id") REFERENCES "public"."payment_requests"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "access_codes_one_per_gift" ON "access_codes" USING btree ("gift_payment_id");--> statement-breakpoint
CREATE UNIQUE INDEX "payment_requests_one_pending_course" ON "payment_requests" USING btree ("student_user_id","course_id","gift") WHERE "payment_requests"."state" = 'PENDING' and "payment_requests"."course_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "payment_requests_one_pending_book" ON "payment_requests" USING btree ("student_user_id","book_id","gift") WHERE "payment_requests"."state" = 'PENDING' and "payment_requests"."book_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "payment_requests_one_pending_bundle" ON "payment_requests" USING btree ("student_user_id","bundle_id","gift") WHERE "payment_requests"."state" = 'PENDING' and "payment_requests"."bundle_id" is not null;--> statement-breakpoint
ALTER TABLE "access_codes" ADD CONSTRAINT "access_codes_origin" CHECK (num_nonnulls("access_codes"."batch_id", "access_codes"."gift_payment_id") = 1);--> statement-breakpoint
ALTER TABLE "payment_requests" ADD CONSTRAINT "payment_requests_installment" CHECK (num_nonnulls("payment_requests"."installment_no", "payment_requests"."installment_count", "payment_requests"."installment_days", "payment_requests"."installment_total") in (0, 4)
        and ("payment_requests"."installment_plan_id" is null or "payment_requests"."installment_no" is not null)
        and ("payment_requests"."installment_no" is null or "payment_requests"."installment_no" between 1 and "payment_requests"."installment_count")
        and ("payment_requests"."installment_plan_id" is not null or coalesce("payment_requests"."installment_no", 1) = 1)
        and ("payment_requests"."installment_no" is null or ("payment_requests"."coupon_id" is null and not "payment_requests"."gift")));--> statement-breakpoint
ALTER TABLE "payment_requests" ADD CONSTRAINT "payment_requests_state" CHECK (("payment_requests"."state" in ('APPROVED', 'REJECTED')) = ("payment_requests"."reviewed_at" is not null and "payment_requests"."reviewed_by_user_id" is not null)
        and ("payment_requests"."state" = 'APPROVED' and "payment_requests"."bundle_id" is null and not "payment_requests"."gift") = ("payment_requests"."grant_id" is not null)
        and ("payment_requests"."state" = 'REJECTED') = ("payment_requests"."reject_reason" is not null));