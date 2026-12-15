CREATE TYPE "public"."invitation_status" AS ENUM('PENDING', 'ACCEPTED', 'DECLINED', 'REVOKED');--> statement-breakpoint
CREATE TYPE "public"."member_status" AS ENUM('ACTIVE', 'REMOVED');--> statement-breakpoint
CREATE TYPE "public"."workspace_status" AS ENUM('PENDING_APPROVAL', 'ACTIVE', 'REJECTED', 'SUSPENDED');--> statement-breakpoint
CREATE TYPE "public"."workspace_student_status" AS ENUM('ACTIVE', 'REMOVED', 'BANNED');--> statement-breakpoint
CREATE TYPE "public"."workspace_type" AS ENUM('TEACHER', 'CENTER');--> statement-breakpoint
CREATE TABLE "workspace_invitations" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"email" text NOT NULL,
	"role_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"extra_permissions" text[] DEFAULT '{}'::text[] NOT NULL,
	"status" "invitation_status" DEFAULT 'PENDING' NOT NULL,
	"invited_by_user_id" uuid NOT NULL,
	"accepted_by_user_id" uuid,
	"expires_at" timestamp with time zone NOT NULL,
	"responded_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "workspace_member_roles" (
	"workspace_id" uuid NOT NULL,
	"member_id" uuid NOT NULL,
	"role_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "workspace_member_roles_member_id_role_id_pk" PRIMARY KEY("member_id","role_id")
);
--> statement-breakpoint
CREATE TABLE "workspace_members" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"is_owner" boolean DEFAULT false NOT NULL,
	"status" "member_status" DEFAULT 'ACTIVE' NOT NULL,
	"extra_permissions" text[] DEFAULT '{}'::text[] NOT NULL,
	"last_active_at" timestamp with time zone,
	"removed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "workspace_roles" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"preset_key" text,
	"permissions" text[] DEFAULT '{}'::text[] NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "workspace_students" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"student_user_id" uuid NOT NULL,
	"status" "workspace_student_status" DEFAULT 'ACTIVE' NOT NULL,
	"joined_at" timestamp with time zone DEFAULT now() NOT NULL,
	"removed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "workspaces" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"type" "workspace_type" NOT NULL,
	"name" text NOT NULL,
	"slug" text NOT NULL,
	"status" "workspace_status" DEFAULT 'PENDING_APPROVAL' NOT NULL,
	"owner_user_id" uuid NOT NULL,
	"contact_phone" text,
	"submitted_at" timestamp with time zone DEFAULT now() NOT NULL,
	"reviewed_at" timestamp with time zone,
	"reviewed_by_user_id" uuid,
	"rejection_reason" text,
	"settings" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"deleted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "workspace_invitations" ADD CONSTRAINT "workspace_invitations_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_invitations" ADD CONSTRAINT "workspace_invitations_invited_by_user_id_users_id_fk" FOREIGN KEY ("invited_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_invitations" ADD CONSTRAINT "workspace_invitations_accepted_by_user_id_users_id_fk" FOREIGN KEY ("accepted_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_member_roles" ADD CONSTRAINT "workspace_member_roles_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_member_roles" ADD CONSTRAINT "workspace_member_roles_member_id_workspace_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."workspace_members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_member_roles" ADD CONSTRAINT "workspace_member_roles_role_id_workspace_roles_id_fk" FOREIGN KEY ("role_id") REFERENCES "public"."workspace_roles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_members" ADD CONSTRAINT "workspace_members_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_members" ADD CONSTRAINT "workspace_members_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_roles" ADD CONSTRAINT "workspace_roles_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_students" ADD CONSTRAINT "workspace_students_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_students" ADD CONSTRAINT "workspace_students_student_user_id_users_id_fk" FOREIGN KEY ("student_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspaces" ADD CONSTRAINT "workspaces_owner_user_id_users_id_fk" FOREIGN KEY ("owner_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspaces" ADD CONSTRAINT "workspaces_reviewed_by_user_id_users_id_fk" FOREIGN KEY ("reviewed_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "workspace_invitations_by_email" ON "workspace_invitations" USING btree ("email") WHERE "workspace_invitations"."status" = 'PENDING';--> statement-breakpoint
CREATE INDEX "workspace_invitations_workspace_id_created_at_index" ON "workspace_invitations" USING btree ("workspace_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "workspace_invitations_invited_by_user_id_index" ON "workspace_invitations" USING btree ("invited_by_user_id");--> statement-breakpoint
CREATE INDEX "workspace_invitations_accepted_by" ON "workspace_invitations" USING btree ("accepted_by_user_id") WHERE "workspace_invitations"."accepted_by_user_id" is not null;--> statement-breakpoint
CREATE INDEX "workspace_member_roles_role_id_index" ON "workspace_member_roles" USING btree ("role_id");--> statement-breakpoint
CREATE INDEX "workspace_member_roles_workspace_id_index" ON "workspace_member_roles" USING btree ("workspace_id");--> statement-breakpoint
CREATE UNIQUE INDEX "workspace_members_active_unique" ON "workspace_members" USING btree ("workspace_id","user_id") WHERE "workspace_members"."status" = 'ACTIVE';--> statement-breakpoint
CREATE INDEX "workspace_members_by_user" ON "workspace_members" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "workspace_roles_name_unique" ON "workspace_roles" USING btree ("workspace_id","name");--> statement-breakpoint
CREATE UNIQUE INDEX "workspace_students_unique" ON "workspace_students" USING btree ("workspace_id","student_user_id");--> statement-breakpoint
CREATE INDEX "workspace_students_by_student" ON "workspace_students" USING btree ("student_user_id");--> statement-breakpoint
CREATE INDEX "workspace_students_workspace_id_status_joined_at_index" ON "workspace_students" USING btree ("workspace_id","status","joined_at");--> statement-breakpoint
CREATE UNIQUE INDEX "workspaces_slug_unique" ON "workspaces" USING btree ("slug") WHERE "workspaces"."deleted_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "workspaces_one_teacher_per_owner" ON "workspaces" USING btree ("owner_user_id") WHERE "workspaces"."type" = 'TEACHER' and "workspaces"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "workspaces_review_queue" ON "workspaces" USING btree ("status","submitted_at");--> statement-breakpoint
CREATE INDEX "workspaces_reviewed_by" ON "workspaces" USING btree ("reviewed_by_user_id") WHERE "workspaces"."reviewed_by_user_id" is not null;--> statement-breakpoint
-- Hand-written below: helper, updated_at triggers, row-level security, privileges.

-- Email of the signed-in user, set by the API only when listing or answering their invitations.
CREATE FUNCTION app_current_user_email() RETURNS text
  LANGUAGE sql STABLE
  AS $$ SELECT nullif(current_setting('app.user_email', true), '') $$;--> statement-breakpoint

CREATE TRIGGER workspaces_set_updated_at BEFORE UPDATE ON "workspaces"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
CREATE TRIGGER workspace_members_set_updated_at BEFORE UPDATE ON "workspace_members"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
CREATE TRIGGER workspace_roles_set_updated_at BEFORE UPDATE ON "workspace_roles"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
CREATE TRIGGER workspace_students_set_updated_at BEFORE UPDATE ON "workspace_students"
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint

-- Row-level security (D36): every table with workspace_id is enabled and forced.
ALTER TABLE "workspace_members" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "workspace_members" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "workspace_roles" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "workspace_roles" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "workspace_member_roles" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "workspace_member_roles" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "workspace_invitations" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "workspace_invitations" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "workspace_students" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "workspace_students" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

-- Members: the workspace sees its staff; a user also sees their own memberships (workspace list,
-- staff detection at sign-in).
CREATE POLICY "workspace_members_select" ON "workspace_members" FOR SELECT TO edu_app
  USING ("workspace_id" = app_current_workspace_id() OR "user_id" = app_current_user_id());--> statement-breakpoint
CREATE POLICY "workspace_members_insert" ON "workspace_members" FOR INSERT TO edu_app
  WITH CHECK ("workspace_id" = app_current_workspace_id());--> statement-breakpoint
CREATE POLICY "workspace_members_update" ON "workspace_members" FOR UPDATE TO edu_app
  USING ("workspace_id" = app_current_workspace_id())
  WITH CHECK ("workspace_id" = app_current_workspace_id());--> statement-breakpoint

CREATE POLICY "workspace_roles_own_workspace" ON "workspace_roles" FOR ALL TO edu_app
  USING ("workspace_id" = app_current_workspace_id())
  WITH CHECK ("workspace_id" = app_current_workspace_id());--> statement-breakpoint

CREATE POLICY "workspace_member_roles_own_workspace" ON "workspace_member_roles" FOR ALL TO edu_app
  USING ("workspace_id" = app_current_workspace_id())
  WITH CHECK ("workspace_id" = app_current_workspace_id());--> statement-breakpoint

-- Invitations: the workspace manages them; the invited person sees the ones sent to their
-- verified email. Answering one runs in the inviting workspace's scope.
CREATE POLICY "workspace_invitations_select" ON "workspace_invitations" FOR SELECT TO edu_app
  USING ("workspace_id" = app_current_workspace_id() OR "email" = app_current_user_email());--> statement-breakpoint
CREATE POLICY "workspace_invitations_insert" ON "workspace_invitations" FOR INSERT TO edu_app
  WITH CHECK ("workspace_id" = app_current_workspace_id());--> statement-breakpoint
CREATE POLICY "workspace_invitations_update" ON "workspace_invitations" FOR UPDATE TO edu_app
  USING ("workspace_id" = app_current_workspace_id())
  WITH CHECK ("workspace_id" = app_current_workspace_id());--> statement-breakpoint

CREATE POLICY "workspace_students_own_workspace" ON "workspace_students" FOR ALL TO edu_app
  USING ("workspace_id" = app_current_workspace_id())
  WITH CHECK ("workspace_id" = app_current_workspace_id());--> statement-breakpoint

-- Privileges: only what the application needs. Removal is soft everywhere except role links.
GRANT SELECT, INSERT, UPDATE ON "workspaces", "workspace_members", "workspace_invitations", "workspace_students" TO edu_app;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "workspace_roles" TO edu_app;--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON "workspace_member_roles" TO edu_app;
