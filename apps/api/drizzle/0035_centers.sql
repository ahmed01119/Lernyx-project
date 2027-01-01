CREATE TYPE "public"."plan_audience" AS ENUM('TEACHER', 'CENTER');--> statement-breakpoint
CREATE TABLE "branches" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"name" text NOT NULL,
	"governorate" text NOT NULL,
	"area" text,
	"address" text,
	"phone" text,
	"map_url" text,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "branches_id_workspace" UNIQUE("id","workspace_id"),
	CONSTRAINT "branches_name" CHECK (char_length("branches"."name") between 2 and 60)
);
--> statement-breakpoint
CREATE TABLE "rooms" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"name" text NOT NULL,
	"seats" integer NOT NULL,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "rooms_seats" CHECK ("rooms"."seats" between 1 and 500),
	CONSTRAINT "rooms_name" CHECK (char_length("rooms"."name") between 1 and 40)
);
--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "governorate" text;--> statement-breakpoint
ALTER TABLE "platform_plan_versions" ADD COLUMN "max_branches" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "platform_plans" ADD COLUMN "audience" "plan_audience" DEFAULT 'TEACHER' NOT NULL;--> statement-breakpoint
ALTER TABLE "branches" ADD CONSTRAINT "branches_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rooms" ADD CONSTRAINT "rooms_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rooms" ADD CONSTRAINT "rooms_branch_fk" FOREIGN KEY ("branch_id","workspace_id") REFERENCES "public"."branches"("id","workspace_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "branches_name_unique" ON "branches" USING btree ("workspace_id",lower("name")) WHERE "branches"."archived_at" is null;--> statement-breakpoint
CREATE INDEX "branches_workspace_id_created_at_index" ON "branches" USING btree ("workspace_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "rooms_name_unique" ON "rooms" USING btree ("branch_id",lower("name")) WHERE "rooms"."archived_at" is null;--> statement-breakpoint
CREATE INDEX "rooms_branch_id_workspace_id_index" ON "rooms" USING btree ("branch_id","workspace_id");--> statement-breakpoint
CREATE INDEX "rooms_workspace_id_index" ON "rooms" USING btree ("workspace_id");--> statement-breakpoint
CREATE UNIQUE INDEX "workspaces_one_center_per_owner" ON "workspaces" USING btree ("owner_user_id") WHERE "workspaces"."type" = 'CENTER' and "workspaces"."deleted_at" is null;--> statement-breakpoint
CREATE TRIGGER branches_set_updated_at BEFORE UPDATE ON "branches"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
CREATE TRIGGER rooms_set_updated_at BEFORE UPDATE ON "rooms"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
-- A center's branches and rooms are its own; archived, never deleted (M5.1, D96).
ALTER TABLE "branches" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "branches" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "branches_own_workspace" ON "branches" FOR ALL TO edu_app
  USING ("workspace_id" = app_current_workspace_id())
  WITH CHECK ("workspace_id" = app_current_workspace_id());--> statement-breakpoint
CREATE POLICY "branches_platform_admin" ON "branches" FOR ALL TO edu_app
  USING (app_is_platform_admin()) WITH CHECK (app_is_platform_admin());--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "branches" TO edu_app;--> statement-breakpoint
ALTER TABLE "rooms" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "rooms" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "rooms_own_workspace" ON "rooms" FOR ALL TO edu_app
  USING ("workspace_id" = app_current_workspace_id())
  WITH CHECK ("workspace_id" = app_current_workspace_id());--> statement-breakpoint
CREATE POLICY "rooms_platform_admin" ON "rooms" FOR ALL TO edu_app
  USING (app_is_platform_admin()) WITH CHECK (app_is_platform_admin());--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "rooms" TO edu_app;--> statement-breakpoint

-- Seed: the centers' free trial (D96: 3 months like teachers, 300 students, 20 GB, 3 staff,
-- 2 branches). The Super Admin can change it like any plan.
INSERT INTO "platform_plans" ("code", "name_ar", "name_en", "is_trial", "is_active", "sort_order", "audience")
  VALUES ('CENTER_TRIAL', 'تجربة مجانية للمراكز', 'Free trial for centers', true, true, 0, 'CENTER');--> statement-breakpoint
INSERT INTO "platform_plan_versions" ("plan_id", "version", "max_students", "max_storage_gb", "max_assistants", "max_branches", "trial_months")
  SELECT "id", 1, 300, 20, 3, 2, 3 FROM "platform_plans" WHERE "code" = 'CENTER_TRIAL';
