ALTER TYPE "public"."member_status" ADD VALUE 'SUSPENDED';--> statement-breakpoint
CREATE TABLE "course_teachers" (
	"workspace_id" uuid NOT NULL,
	"course_id" uuid NOT NULL,
	"teacher_user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "course_teachers_course_id_teacher_user_id_pk" PRIMARY KEY("course_id","teacher_user_id")
);
--> statement-breakpoint
ALTER TABLE "workspace_invitations" ADD COLUMN "as_teacher" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "workspace_invitations" ADD COLUMN "teacher_subject_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL;--> statement-breakpoint
ALTER TABLE "workspace_invitations" ADD COLUMN "teacher_grade_level_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL;--> statement-breakpoint
ALTER TABLE "workspace_members" ADD COLUMN "is_teacher" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "workspace_members" ADD COLUMN "teacher_subject_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL;--> statement-breakpoint
ALTER TABLE "workspace_members" ADD COLUMN "teacher_grade_level_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL;--> statement-breakpoint
ALTER TABLE "workspace_members" ADD COLUMN "suspended_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "platform_plan_versions" ADD COLUMN "max_teachers" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "course_teachers" ADD CONSTRAINT "course_teachers_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "course_teachers" ADD CONSTRAINT "course_teachers_course_id_courses_id_fk" FOREIGN KEY ("course_id") REFERENCES "public"."courses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "course_teachers" ADD CONSTRAINT "course_teachers_teacher_user_id_users_id_fk" FOREIGN KEY ("teacher_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "course_teachers_workspace_id_teacher_user_id_index" ON "course_teachers" USING btree ("workspace_id","teacher_user_id");--> statement-breakpoint
CREATE INDEX "course_teachers_teacher_user_id_index" ON "course_teachers" USING btree ("teacher_user_id");--> statement-breakpoint
-- A center's teachers are linked to its courses (M5.2, R3); the course stays the center's.
ALTER TABLE "course_teachers" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "course_teachers" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "course_teachers_own_workspace" ON "course_teachers" FOR ALL TO edu_app
  USING ("workspace_id" = app_current_workspace_id())
  WITH CHECK ("workspace_id" = app_current_workspace_id());--> statement-breakpoint
CREATE POLICY "course_teachers_platform_admin" ON "course_teachers" FOR ALL TO edu_app
  USING (app_is_platform_admin()) WITH CHECK (app_is_platform_admin());--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON "course_teachers" TO edu_app;--> statement-breakpoint

-- The centers' free trial gets 5 teachers (D97).
UPDATE "platform_plan_versions" SET "max_teachers" = 5
  WHERE "plan_id" = (SELECT "id" FROM "platform_plans" WHERE "code" = 'CENTER_TRIAL');--> statement-breakpoint

-- Centers made in M5.1 started with the teacher presets: those nobody holds give way to the
-- center presets (D97). A preset someone holds stays, as the owner may rely on it.
DELETE FROM "workspace_roles" r USING "workspaces" w
  WHERE r."workspace_id" = w."id" AND w."type" = 'CENTER' AND r."preset_key" IN ('SUPPORT', 'FINANCE', 'GRADING', 'CONTENT', 'STUDENT_AFFAIRS', 'SUPERVISOR')
  AND NOT EXISTS (SELECT 1 FROM "workspace_member_roles" mr WHERE mr."role_id" = r."id");--> statement-breakpoint
INSERT INTO "workspace_roles" ("workspace_id", "name", "preset_key", "permissions")
  SELECT w."id", 'Manager', 'MANAGER', ARRAY['workspace.settings.view', 'workspace.settings.edit', 'workspace.public_page.edit', 'members.view', 'members.invite', 'members.edit', 'members.remove', 'roles.manage', 'staff.activity.view', 'staff.performance.view', 'students.view', 'students.edit', 'students.remove', 'students.ban', 'students.device.view', 'students.device.remove', 'students.access.manage', 'students.progress.view', 'students.notes.manage', 'students.export', 'content.course.view', 'content.course.create', 'content.course.edit', 'content.course.delete', 'content.lesson.publish', 'content.media.upload', 'content.book.view', 'content.book.manage', 'commerce.product.manage', 'commerce.price.edit', 'commerce.code.view', 'commerce.code.generate', 'commerce.code.export', 'commerce.receipt.view', 'commerce.receipt.approve', 'commerce.order.view', 'commerce.refund', 'commerce.coupon.manage', 'assessment.exam.view', 'assessment.exam.manage', 'assessment.question.manage', 'assessment.assignment.manage', 'assessment.grade', 'assessment.result.view', 'assessment.attempt.grant', 'learning.task.manage', 'learning.alert.view', 'learning.alert.manage', 'learning.followup.manage', 'support.ticket.view', 'support.ticket.reply', 'support.ticket.assign', 'support.ticket.close', 'notifications.announcement.send', 'reports.view', 'reports.export', 'reports.financial.view', 'audit.log.view', 'centers.branch.manage', 'centers.group.manage', 'centers.schedule.manage', 'centers.attendance.mark', 'centers.attendance.edit', 'centers.import', 'centers.teacher.manage', 'centers.group.view_all', 'centers.student.register', 'centers.payment.collect', 'centers.payment.view', 'live.session.manage', 'reviews.reply', 'ai.assistant.use']::text[]
  FROM "workspaces" w WHERE w."type" = 'CENTER'
  ON CONFLICT ("workspace_id", "name") DO NOTHING;--> statement-breakpoint
INSERT INTO "workspace_roles" ("workspace_id", "name", "preset_key", "permissions")
  SELECT w."id", 'Teacher', 'TEACHER', ARRAY['content.course.view', 'content.course.create', 'content.course.edit', 'content.lesson.publish', 'content.media.upload', 'content.book.view', 'students.view', 'students.progress.view', 'assessment.exam.view', 'assessment.exam.manage', 'assessment.question.manage', 'assessment.assignment.manage', 'assessment.grade', 'assessment.result.view', 'centers.attendance.mark', 'learning.alert.view']::text[]
  FROM "workspaces" w WHERE w."type" = 'CENTER'
  ON CONFLICT ("workspace_id", "name") DO NOTHING;--> statement-breakpoint
INSERT INTO "workspace_roles" ("workspace_id", "name", "preset_key", "permissions")
  SELECT w."id", 'Reception', 'RECEPTION', ARRAY['students.view', 'students.edit', 'centers.student.register', 'centers.group.view_all', 'centers.attendance.mark', 'centers.payment.collect', 'centers.payment.view']::text[]
  FROM "workspaces" w WHERE w."type" = 'CENTER'
  ON CONFLICT ("workspace_id", "name") DO NOTHING;--> statement-breakpoint
INSERT INTO "workspace_roles" ("workspace_id", "name", "preset_key", "permissions")
  SELECT w."id", 'Accountant', 'ACCOUNTANT', ARRAY['students.view', 'centers.group.view_all', 'centers.payment.view', 'commerce.receipt.view', 'commerce.order.view', 'reports.view', 'reports.financial.view', 'reports.export']::text[]
  FROM "workspaces" w WHERE w."type" = 'CENTER'
  ON CONFLICT ("workspace_id", "name") DO NOTHING;
