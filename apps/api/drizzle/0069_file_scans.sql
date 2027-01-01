CREATE TYPE "public"."file_scan_state" AS ENUM('WAITING', 'CLEAN', 'INFECTED');--> statement-breakpoint
CREATE TABLE "file_scans" (
	"ref" text PRIMARY KEY NOT NULL,
	"workspace_id" uuid NOT NULL,
	"sender_user_id" uuid,
	"file_name" text,
	"state" "file_scan_state" DEFAULT 'WAITING' NOT NULL,
	"tries" smallint DEFAULT 0 NOT NULL,
	"scanned_at" timestamp with time zone,
	"found" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "file_scans" ADD CONSTRAINT "file_scans_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "file_scans" ADD CONSTRAINT "file_scans_sender_user_id_users_id_fk" FOREIGN KEY ("sender_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "file_scans_waiting" ON "file_scans" USING btree ("tries","created_at") WHERE "file_scans"."state" = 'WAITING';--> statement-breakpoint
CREATE INDEX "file_scans_workspace_id_index" ON "file_scans" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "file_scans_sender_user_id_index" ON "file_scans" USING btree ("sender_user_id");--> statement-breakpoint

-- Hand-written below (section 8.5): trigger, row-level security, privileges.
CREATE TRIGGER file_scans_set_updated_at BEFORE UPDATE ON "file_scans"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
-- The key of a file begins with its workspace: one workspace cannot speak of another's file.
ALTER TABLE "file_scans" ADD CONSTRAINT "file_scans_own_ref"
  CHECK (starts_with("ref", "workspace_id"::text || '/'));--> statement-breakpoint

ALTER TABLE "file_scans" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "file_scans" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
-- A workspace notes its files, as not scanned. Only the worker, and the door, say more.
CREATE POLICY "file_scans_note" ON "file_scans" FOR INSERT TO edu_app
  WITH CHECK ("workspace_id" = app_current_workspace_id() AND "state" = 'WAITING');--> statement-breakpoint
CREATE POLICY "file_scans_platform_admin" ON "file_scans" FOR ALL TO edu_app
  USING (app_is_platform_admin()) WITH CHECK (app_is_platform_admin());--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "file_scans" TO edu_app;
