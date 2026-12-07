CREATE TYPE "public"."audit_actor_type" AS ENUM('USER', 'PLATFORM_ADMIN', 'SYSTEM');--> statement-breakpoint
CREATE TABLE "audit_logs" (
	"id" uuid DEFAULT uuidv7() NOT NULL,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL,
	"workspace_id" uuid,
	"actor_type" "audit_actor_type" NOT NULL,
	"actor_user_id" uuid,
	"action" text NOT NULL,
	"entity_type" text NOT NULL,
	"entity_id" uuid,
	"before" jsonb,
	"after" jsonb,
	"request_id" text,
	"ip" "inet",
	"user_agent" text,
	CONSTRAINT "audit_logs_occurred_at_id_pk" PRIMARY KEY("occurred_at","id")
) PARTITION BY RANGE ("occurred_at"); -- hand-written: monthly partitions
--> statement-breakpoint
CREATE INDEX "audit_logs_workspace_id_occurred_at_index" ON "audit_logs" USING btree ("workspace_id","occurred_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "audit_logs_entity_type_entity_id_occurred_at_index" ON "audit_logs" USING btree ("entity_type","entity_id","occurred_at" DESC NULLS LAST);--> statement-breakpoint

-- Hand-written below: partitions, row-level security, privileges.

SELECT ensure_monthly_partitions('audit_logs', 12);--> statement-breakpoint

ALTER TABLE "audit_logs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "audit_logs" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

-- Workspace staff read their own workspace's log. Platform-level rows (workspace_id NULL) are
-- not visible through the app role; Super Admin access is designed with M0.5.
CREATE POLICY "audit_logs_select_own_workspace" ON "audit_logs" FOR SELECT TO edu_app
  USING ("workspace_id" = app_current_workspace_id());--> statement-breakpoint

-- Rows are written only for the transaction's own scope (or as platform-level rows when unscoped).
CREATE POLICY "audit_logs_insert_own_scope" ON "audit_logs" FOR INSERT TO edu_app
  WITH CHECK ("workspace_id" IS NOT DISTINCT FROM app_current_workspace_id());--> statement-breakpoint

-- Append-only: no UPDATE or DELETE for the app. Privileges are on the parent table only, so
-- partitions cannot be queried directly (which would bypass the policies above).
GRANT SELECT, INSERT ON "audit_logs" TO edu_app;
