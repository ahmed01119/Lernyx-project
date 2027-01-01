CREATE TABLE "own_platforms" (
	"workspace_id" uuid PRIMARY KEY NOT NULL,
	"live_name" text,
	"live_address" text,
	"approved_at" timestamp with time zone,
	"request_name" text,
	"request_address" text,
	"request_state" text,
	"request_reason" text,
	"requested_at" timestamp with time zone,
	"requested_by_user_id" uuid,
	"decided_at" timestamp with time zone,
	"decided_by_user_id" uuid,
	"color" text DEFAULT 'red' NOT NULL,
	"logo_ref" text,
	"suspended_at" timestamp with time zone,
	"suspended_reason" text,
	"suspended_by_user_id" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "own_platforms_live" CHECK (("own_platforms"."live_name" is null) = ("own_platforms"."live_address" is null)),
	CONSTRAINT "own_platforms_request" CHECK (("own_platforms"."request_state" is null) = ("own_platforms"."request_name" is null)
          and ("own_platforms"."request_state" is null) = ("own_platforms"."request_address" is null)
          and ("own_platforms"."request_state" is null) = ("own_platforms"."requested_at" is null)
          and "own_platforms"."request_state" in ('PENDING', 'REJECTED')),
	CONSTRAINT "own_platforms_suspended" CHECK (("own_platforms"."suspended_at" is null) = ("own_platforms"."suspended_reason" is null))
);
--> statement-breakpoint
CREATE TABLE "platform_addresses" (
	"address" text PRIMARY KEY NOT NULL,
	"workspace_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"until" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "platform_addresses_kind" CHECK ("platform_addresses"."kind" in ('LIVE', 'REQUESTED', 'OLD')),
	CONSTRAINT "platform_addresses_until" CHECK (("platform_addresses"."kind" = 'OLD') = ("platform_addresses"."until" is not null))
);
--> statement-breakpoint
ALTER TABLE "platform_plan_versions" ADD COLUMN "own_platform" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "own_platforms" ADD CONSTRAINT "own_platforms_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "own_platforms" ADD CONSTRAINT "own_platforms_requested_by_user_id_users_id_fk" FOREIGN KEY ("requested_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "own_platforms" ADD CONSTRAINT "own_platforms_decided_by_user_id_users_id_fk" FOREIGN KEY ("decided_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "own_platforms" ADD CONSTRAINT "own_platforms_suspended_by_user_id_users_id_fk" FOREIGN KEY ("suspended_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform_addresses" ADD CONSTRAINT "platform_addresses_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "own_platforms_requested_by_user_id_index" ON "own_platforms" USING btree ("requested_by_user_id");--> statement-breakpoint
CREATE INDEX "own_platforms_decided_by_user_id_index" ON "own_platforms" USING btree ("decided_by_user_id");--> statement-breakpoint
CREATE INDEX "own_platforms_suspended_by_user_id_index" ON "own_platforms" USING btree ("suspended_by_user_id");--> statement-breakpoint
CREATE INDEX "own_platforms_waiting" ON "own_platforms" USING btree ("requested_at") WHERE "own_platforms"."request_state" = 'PENDING';--> statement-breakpoint
CREATE INDEX "platform_addresses_workspace_id_index" ON "platform_addresses" USING btree ("workspace_id");--> statement-breakpoint

CREATE TRIGGER own_platforms_set_updated_at BEFORE UPDATE ON "own_platforms"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
ALTER TABLE "own_platforms" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "own_platforms" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "own_platforms_own_workspace" ON "own_platforms" FOR ALL TO edu_app
  USING ("workspace_id" = app_current_workspace_id())
  WITH CHECK ("workspace_id" = app_current_workspace_id());--> statement-breakpoint
CREATE POLICY "own_platforms_platform_admin" ON "own_platforms" FOR ALL TO edu_app
  USING (app_is_platform_admin()) WITH CHECK (app_is_platform_admin());--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "own_platforms" TO edu_app;--> statement-breakpoint

-- Addresses are public, like page addresses: anyone reads; only the workspace or the Super Admin writes.
ALTER TABLE "platform_addresses" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "platform_addresses" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "platform_addresses_read" ON "platform_addresses" FOR SELECT TO edu_app USING (true);--> statement-breakpoint
CREATE POLICY "platform_addresses_own_workspace" ON "platform_addresses" FOR ALL TO edu_app
  USING ("workspace_id" = app_current_workspace_id())
  WITH CHECK ("workspace_id" = app_current_workspace_id());--> statement-breakpoint
CREATE POLICY "platform_addresses_platform_admin" ON "platform_addresses" FOR ALL TO edu_app
  USING (app_is_platform_admin()) WITH CHECK (app_is_platform_admin());--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "platform_addresses" TO edu_app;
