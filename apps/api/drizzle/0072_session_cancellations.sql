CREATE TYPE "public"."session_kind" AS ENUM('REGULAR', 'MAKEUP', 'EXTRA');--> statement-breakpoint
ALTER TABLE "group_sessions" ADD COLUMN "cancelled_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "group_sessions" ADD COLUMN "cancelled_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "group_sessions" ADD COLUMN "cancel_reason" text;--> statement-breakpoint
ALTER TABLE "group_sessions" ADD COLUMN "kind" "session_kind" DEFAULT 'REGULAR' NOT NULL;--> statement-breakpoint
ALTER TABLE "group_sessions" ADD COLUMN "makeup_for_id" uuid;--> statement-breakpoint
ALTER TABLE "group_sessions" ADD CONSTRAINT "group_sessions_cancelled_by_user_id_users_id_fk" FOREIGN KEY ("cancelled_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_sessions" ADD CONSTRAINT "group_sessions_makeup_fk" FOREIGN KEY ("makeup_for_id","workspace_id") REFERENCES "public"."group_sessions"("id","workspace_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "group_sessions_one_makeup" ON "group_sessions" USING btree ("makeup_for_id") WHERE "group_sessions"."makeup_for_id" is not null and "group_sessions"."cancelled_at" is null;--> statement-breakpoint
CREATE INDEX "group_sessions_cancelled_by" ON "group_sessions" USING btree ("cancelled_by_user_id") WHERE "group_sessions"."cancelled_by_user_id" is not null;--> statement-breakpoint
ALTER TABLE "group_sessions" ADD CONSTRAINT "group_sessions_cancelled" CHECK (("group_sessions"."cancelled_at" is null) = ("group_sessions"."cancelled_by_user_id" is null)
        and ("group_sessions"."cancel_reason" is null or "group_sessions"."cancelled_at" is not null));--> statement-breakpoint
ALTER TABLE "group_sessions" ADD CONSTRAINT "group_sessions_makeup" CHECK (("group_sessions"."kind" = 'MAKEUP') = ("group_sessions"."makeup_for_id" is not null));--> statement-breakpoint
-- A cancelled session frees its room and its teacher (M5.7): the two exclusions skip it.
ALTER TABLE "group_sessions" DROP CONSTRAINT "group_sessions_room_free";--> statement-breakpoint
ALTER TABLE "group_sessions" DROP CONSTRAINT "group_sessions_teacher_free";--> statement-breakpoint
ALTER TABLE "group_sessions" ADD CONSTRAINT "group_sessions_room_free"
  EXCLUDE USING gist ("room_id" WITH =, tstzrange("starts_at", "ends_at") WITH &&)
  WHERE ("room_id" IS NOT NULL AND "cancelled_at" IS NULL);--> statement-breakpoint
ALTER TABLE "group_sessions" ADD CONSTRAINT "group_sessions_teacher_free"
  EXCLUDE USING gist ("workspace_id" WITH =, "teacher_user_id" WITH =, tstzrange("starts_at", "ends_at") WITH &&)
  WHERE ("cancelled_at" IS NULL);
