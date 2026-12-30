CREATE TYPE "public"."enrollment_end_reason" AS ENUM('SCHEDULE', 'MONEY', 'MOVED_AWAY', 'OTHER', 'TRANSFER');--> statement-breakpoint
ALTER TABLE "group_enrollments" DROP CONSTRAINT "group_enrollments_end";--> statement-breakpoint
ALTER TABLE "group_enrollments" ADD COLUMN "end_reason" "enrollment_end_reason";--> statement-breakpoint
ALTER TABLE "group_enrollments" ADD COLUMN "end_note" text;--> statement-breakpoint
ALTER TABLE "group_enrollments" ADD COLUMN "ended_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "group_enrollments" ADD COLUMN "transferred_to_group_id" uuid;--> statement-breakpoint
ALTER TABLE "group_enrollments" ADD CONSTRAINT "group_enrollments_ended_by_user_id_users_id_fk" FOREIGN KEY ("ended_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_enrollments" ADD CONSTRAINT "group_enrollments_moved_fk" FOREIGN KEY ("transferred_to_group_id","workspace_id") REFERENCES "public"."study_groups"("id","workspace_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "group_enrollments_transferred_to_group_id_index" ON "group_enrollments" USING btree ("transferred_to_group_id");--> statement-breakpoint
CREATE INDEX "group_enrollments_ended_by_user_id_index" ON "group_enrollments" USING btree ("ended_by_user_id");--> statement-breakpoint
ALTER TABLE "group_enrollments" ADD CONSTRAINT "group_enrollments_end" CHECK (("group_enrollments"."status" = 'ENDED') = ("group_enrollments"."ended_at" is not null)
        and ("group_enrollments"."status" = 'ENDED') = ("group_enrollments"."end_reason" is not null)
        and ("group_enrollments"."end_reason" = 'TRANSFER') = ("group_enrollments"."transferred_to_group_id" is not null)
        and char_length("group_enrollments"."end_note") <= 200);