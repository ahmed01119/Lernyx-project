CREATE TYPE "public"."attendance_method" AS ENUM('HAND', 'NUMBER', 'CARD', 'ONLINE', 'AUTO');--> statement-breakpoint
CREATE TYPE "public"."attendance_status" AS ENUM('PRESENT', 'LATE', 'ABSENT', 'EXCUSED');--> statement-breakpoint
CREATE TABLE "attendance_records" (
	"session_id" uuid NOT NULL,
	"student_id" uuid NOT NULL,
	"workspace_id" uuid NOT NULL,
	"status" "attendance_status" NOT NULL,
	"method" "attendance_method" NOT NULL,
	"checked_in_at" timestamp with time zone,
	"marked_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "attendance_records_session_id_student_id_pk" PRIMARY KEY("session_id","student_id"),
	CONSTRAINT "attendance_records_method" CHECK (("attendance_records"."marked_by_user_id" is null) = ("attendance_records"."method" in ('ONLINE', 'AUTO')))
);
--> statement-breakpoint
-- Hand-written: the students a center has get numbers in the order they came, and a card each.
ALTER TABLE "center_students" ADD COLUMN "student_number" integer;--> statement-breakpoint
ALTER TABLE "center_students" ADD COLUMN "card_code" text;--> statement-breakpoint
UPDATE "center_students" c SET "student_number" = n.number
  FROM (SELECT "id", 1000 + row_number() OVER (PARTITION BY "workspace_id" ORDER BY "created_at", "id") AS number
        FROM "center_students") n
  WHERE n."id" = c."id";--> statement-breakpoint
UPDATE "center_students" c SET "card_code" = (
  SELECT string_agg(substr('23456789ABCDEFGHJKMNPQRSTUVWXYZ', 1 + floor(random() * 31)::int, 1), '')
  FROM generate_series(1, 8) WHERE c."id" IS NOT NULL);--> statement-breakpoint
ALTER TABLE "center_students" ALTER COLUMN "student_number" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "center_students" ALTER COLUMN "card_code" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "group_sessions" ADD COLUMN "attendance_closed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "attendance_records" ADD CONSTRAINT "attendance_records_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_records" ADD CONSTRAINT "attendance_records_marked_by_user_id_users_id_fk" FOREIGN KEY ("marked_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_records" ADD CONSTRAINT "attendance_records_session_fk" FOREIGN KEY ("session_id","workspace_id") REFERENCES "public"."group_sessions"("id","workspace_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_records" ADD CONSTRAINT "attendance_records_student_fk" FOREIGN KEY ("student_id","workspace_id") REFERENCES "public"."center_students"("id","workspace_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "attendance_records_student_id_workspace_id_index" ON "attendance_records" USING btree ("student_id","workspace_id");--> statement-breakpoint
CREATE INDEX "attendance_records_workspace_id_index" ON "attendance_records" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "attendance_records_marked_by_user_id_index" ON "attendance_records" USING btree ("marked_by_user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "center_students_number_unique" ON "center_students" USING btree ("workspace_id","student_number");--> statement-breakpoint
CREATE UNIQUE INDEX "center_students_card_unique" ON "center_students" USING btree ("workspace_id","card_code");--> statement-breakpoint
CREATE INDEX "group_sessions_to_close" ON "group_sessions" USING btree ("ends_at") WHERE "group_sessions"."attendance_closed_at" is null;;--> statement-breakpoint
-- Hand-written below: updated_at trigger, row-level security, privileges.
CREATE TRIGGER attendance_records_set_updated_at BEFORE UPDATE ON "attendance_records"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
ALTER TABLE "attendance_records" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "attendance_records" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "attendance_records_own_workspace" ON "attendance_records" FOR ALL TO edu_app
  USING ("workspace_id" = app_current_workspace_id())
  WITH CHECK ("workspace_id" = app_current_workspace_id());--> statement-breakpoint
CREATE POLICY "attendance_records_platform_admin" ON "attendance_records" FOR ALL TO edu_app
  USING (app_is_platform_admin()) WITH CHECK (app_is_platform_admin());--> statement-breakpoint
-- A mark taken by mistake is cleared: the only delete.
GRANT SELECT, INSERT, UPDATE, DELETE ON "attendance_records" TO edu_app;
