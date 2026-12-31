ALTER TYPE "public"."session_revoke_reason" ADD VALUE 'ACCOUNT_CLOSED';--> statement-breakpoint
ALTER TABLE "users" DROP CONSTRAINT "users_has_identifier";--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "closed_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "users_closed" ON "users" USING btree ("closed_at") WHERE "users"."closed_at" is not null and "users"."deleted_at" is null;--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_has_identifier" CHECK ("users"."phone" is not null or "users"."email" is not null or "users"."deleted_at" is not null);--> statement-breakpoint

-- Hand-written (section 8.5): what erasing an account needs (M11.2).
GRANT DELETE ON "notifications" TO edu_app;--> statement-breakpoint
-- A consent stays as it was given; only the address it came from can be cleared.
GRANT UPDATE ("ip") ON "user_consents" TO edu_app;
