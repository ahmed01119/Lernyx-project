CREATE TYPE "public"."complaint_topic" AS ENUM('CONTENT', 'PAYMENT', 'STAFF', 'OTHER');--> statement-breakpoint
ALTER TYPE "public"."ticket_type" ADD VALUE 'COMPLAINT';--> statement-breakpoint
ALTER TABLE "tickets" ALTER COLUMN "course_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "tickets" ALTER COLUMN "about" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "tickets" ADD COLUMN "topic" "complaint_topic";--> statement-breakpoint
ALTER TABLE "tickets" ADD COLUMN "child_user_id" uuid;--> statement-breakpoint
ALTER TABLE "tickets" ADD CONSTRAINT "tickets_child_user_id_users_id_fk" FOREIGN KEY ("child_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "tickets_child" ON "tickets" USING btree ("child_user_id") WHERE "tickets"."child_user_id" is not null;--> statement-breakpoint
ALTER TABLE "tickets" ADD CONSTRAINT "tickets_type_fields" CHECK (case when "tickets"."type" = 'HELP'
        then "tickets"."course_id" is not null and "tickets"."about" is not null and "tickets"."topic" is null and "tickets"."child_user_id" is null
        else "tickets"."course_id" is null and "tickets"."about" is null and "tickets"."topic" is not null end);--> statement-breakpoint
-- A center's preset "Manager" role holds everything staff can hold (D97), where it keeps its name.
UPDATE "workspace_roles" SET "permissions" = array_append("permissions", 'support.complaint.manage')
  WHERE "preset_key" = 'MANAGER' AND "name" = 'Manager'
    AND NOT ('support.complaint.manage' = ANY ("permissions"));
