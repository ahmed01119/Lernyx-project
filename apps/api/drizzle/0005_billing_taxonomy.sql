CREATE TYPE "public"."platform_payment_method" AS ENUM('INSTAPAY', 'VODAFONE_CASH', 'BANK_TRANSFER', 'CASH', 'OTHER');--> statement-breakpoint
CREATE TABLE "platform_plan_versions" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"plan_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"max_students" integer NOT NULL,
	"max_storage_gb" integer NOT NULL,
	"max_assistants" integer NOT NULL,
	"trial_months" integer,
	"prices" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "platform_plans" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"code" text NOT NULL,
	"name_ar" text NOT NULL,
	"name_en" text NOT NULL,
	"is_trial" boolean DEFAULT false NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "platform_plans_code_unique" UNIQUE("code")
);
--> statement-breakpoint
CREATE TABLE "workspace_subscription_payments" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"subscription_id" uuid NOT NULL,
	"amount_piasters" integer NOT NULL,
	"method" "platform_payment_method" NOT NULL,
	"reference" text,
	"paid_at" timestamp with time zone NOT NULL,
	"notes" text,
	"recorded_by_user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "workspace_subscriptions" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"plan_version_id" uuid NOT NULL,
	"is_trial" boolean DEFAULT false NOT NULL,
	"period_months" integer,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"grace_days" integer DEFAULT 7 NOT NULL,
	"canceled_at" timestamp with time zone,
	"created_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "academic_years" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"label" text NOT NULL,
	"starts_on" date NOT NULL,
	"ends_on" date NOT NULL,
	"is_current" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "education_stages" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"system_id" uuid NOT NULL,
	"code" text NOT NULL,
	"name_ar" text NOT NULL,
	"name_en" text NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "education_systems" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"code" text NOT NULL,
	"name_ar" text NOT NULL,
	"name_en" text NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "grade_levels" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"stage_id" uuid NOT NULL,
	"code" text NOT NULL,
	"name_ar" text NOT NULL,
	"name_en" text NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "grade_subjects" (
	"grade_level_id" uuid NOT NULL,
	"subject_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "grade_subjects_grade_level_id_subject_id_pk" PRIMARY KEY("grade_level_id","subject_id")
);
--> statement-breakpoint
CREATE TABLE "subjects" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"code" text NOT NULL,
	"name_ar" text NOT NULL,
	"name_en" text NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "student_profiles" ADD COLUMN "grade_level_id" uuid;--> statement-breakpoint
ALTER TABLE "platform_plan_versions" ADD CONSTRAINT "platform_plan_versions_plan_id_platform_plans_id_fk" FOREIGN KEY ("plan_id") REFERENCES "public"."platform_plans"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform_plan_versions" ADD CONSTRAINT "platform_plan_versions_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_subscription_payments" ADD CONSTRAINT "workspace_subscription_payments_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_subscription_payments" ADD CONSTRAINT "workspace_subscription_payments_subscription_id_workspace_subscriptions_id_fk" FOREIGN KEY ("subscription_id") REFERENCES "public"."workspace_subscriptions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_subscription_payments" ADD CONSTRAINT "workspace_subscription_payments_recorded_by_user_id_users_id_fk" FOREIGN KEY ("recorded_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_subscriptions" ADD CONSTRAINT "workspace_subscriptions_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_subscriptions" ADD CONSTRAINT "workspace_subscriptions_plan_version_id_platform_plan_versions_id_fk" FOREIGN KEY ("plan_version_id") REFERENCES "public"."platform_plan_versions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_subscriptions" ADD CONSTRAINT "workspace_subscriptions_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "education_stages" ADD CONSTRAINT "education_stages_system_id_education_systems_id_fk" FOREIGN KEY ("system_id") REFERENCES "public"."education_systems"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "grade_levels" ADD CONSTRAINT "grade_levels_stage_id_education_stages_id_fk" FOREIGN KEY ("stage_id") REFERENCES "public"."education_stages"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "grade_subjects" ADD CONSTRAINT "grade_subjects_grade_level_id_grade_levels_id_fk" FOREIGN KEY ("grade_level_id") REFERENCES "public"."grade_levels"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "grade_subjects" ADD CONSTRAINT "grade_subjects_subject_id_subjects_id_fk" FOREIGN KEY ("subject_id") REFERENCES "public"."subjects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "platform_plan_versions_plan_id_version_index" ON "platform_plan_versions" USING btree ("plan_id","version");--> statement-breakpoint
CREATE INDEX "platform_plan_versions_created_by" ON "platform_plan_versions" USING btree ("created_by_user_id") WHERE "platform_plan_versions"."created_by_user_id" is not null;--> statement-breakpoint
CREATE INDEX "workspace_subscription_payments_workspace_id_paid_at_index" ON "workspace_subscription_payments" USING btree ("workspace_id","paid_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "workspace_subscription_payments_subscription_id_index" ON "workspace_subscription_payments" USING btree ("subscription_id");--> statement-breakpoint
CREATE INDEX "workspace_subscription_payments_recorded_by_user_id_index" ON "workspace_subscription_payments" USING btree ("recorded_by_user_id");--> statement-breakpoint
CREATE INDEX "workspace_subscriptions_workspace_id_starts_at_index" ON "workspace_subscriptions" USING btree ("workspace_id","starts_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "workspace_subscriptions_plan_version_id_index" ON "workspace_subscriptions" USING btree ("plan_version_id");--> statement-breakpoint
CREATE INDEX "workspace_subscriptions_created_by" ON "workspace_subscriptions" USING btree ("created_by_user_id") WHERE "workspace_subscriptions"."created_by_user_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "academic_years_label_index" ON "academic_years" USING btree ("label");--> statement-breakpoint
CREATE UNIQUE INDEX "academic_years_one_current" ON "academic_years" USING btree ("is_current") WHERE "academic_years"."is_current";--> statement-breakpoint
CREATE UNIQUE INDEX "education_stages_system_id_code_index" ON "education_stages" USING btree ("system_id","code");--> statement-breakpoint
CREATE UNIQUE INDEX "education_systems_code_index" ON "education_systems" USING btree ("code");--> statement-breakpoint
CREATE UNIQUE INDEX "grade_levels_stage_id_code_index" ON "grade_levels" USING btree ("stage_id","code");--> statement-breakpoint
CREATE INDEX "grade_subjects_subject_id_index" ON "grade_subjects" USING btree ("subject_id");--> statement-breakpoint
CREATE UNIQUE INDEX "subjects_code_index" ON "subjects" USING btree ("code");--> statement-breakpoint
ALTER TABLE "student_profiles" ADD CONSTRAINT "student_profiles_grade_level_id_grade_levels_id_fk" FOREIGN KEY ("grade_level_id") REFERENCES "public"."grade_levels"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "student_profiles_grade" ON "student_profiles" USING btree ("grade_level_id") WHERE "student_profiles"."grade_level_id" is not null;--> statement-breakpoint

-- Hand-written below: triggers, row-level security, privileges, seed data.

CREATE TRIGGER platform_plans_set_updated_at BEFORE UPDATE ON "platform_plans" FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
CREATE TRIGGER education_systems_set_updated_at BEFORE UPDATE ON "education_systems" FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
CREATE TRIGGER education_stages_set_updated_at BEFORE UPDATE ON "education_stages" FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
CREATE TRIGGER grade_levels_set_updated_at BEFORE UPDATE ON "grade_levels" FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
CREATE TRIGGER subjects_set_updated_at BEFORE UPDATE ON "subjects" FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint
CREATE TRIGGER academic_years_set_updated_at BEFORE UPDATE ON "academic_years" FOR EACH ROW EXECUTE FUNCTION set_updated_at();--> statement-breakpoint

-- A workspace reads its own subscriptions and payments; only the Super Admin writes them.
ALTER TABLE "workspace_subscriptions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "workspace_subscriptions" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "workspace_subscriptions_select_own_workspace" ON "workspace_subscriptions" FOR SELECT TO edu_app
  USING ("workspace_id" = app_current_workspace_id());--> statement-breakpoint
CREATE POLICY "workspace_subscriptions_platform_admin" ON "workspace_subscriptions" FOR ALL TO edu_app
  USING (app_is_platform_admin()) WITH CHECK (app_is_platform_admin());--> statement-breakpoint
ALTER TABLE "workspace_subscription_payments" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "workspace_subscription_payments" FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "workspace_subscription_payments_select_own_workspace" ON "workspace_subscription_payments" FOR SELECT TO edu_app
  USING ("workspace_id" = app_current_workspace_id());--> statement-breakpoint
CREATE POLICY "workspace_subscription_payments_platform_admin" ON "workspace_subscription_payments" FOR ALL TO edu_app
  USING (app_is_platform_admin()) WITH CHECK (app_is_platform_admin());--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "workspace_subscriptions" TO edu_app;--> statement-breakpoint
GRANT SELECT, INSERT ON "workspace_subscription_payments" TO edu_app;--> statement-breakpoint

-- Platform lookup data: written only through Super Admin endpoints (checked by AdminGuard).
GRANT SELECT, INSERT, UPDATE ON "platform_plans", "platform_plan_versions", "education_systems",
  "education_stages", "grade_levels", "subjects", "academic_years" TO edu_app;--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON "grade_subjects" TO edu_app;--> statement-breakpoint

-- Seed: the free trial (D24, D27: 3 months, 100 students, 10 GB, 1 assistant). Paid plans and
-- prices are created by the Super Admin.
INSERT INTO "platform_plans" ("code", "name_ar", "name_en", "is_trial", "is_active", "sort_order")
  VALUES ('TRIAL', 'تجربة مجانية', 'Free trial', true, true, 0);--> statement-breakpoint
INSERT INTO "platform_plan_versions" ("plan_id", "version", "max_students", "max_storage_gb", "max_assistants", "trial_months")
  SELECT "id", 1, 100, 10, 1, 3 FROM "platform_plans" WHERE "code" = 'TRIAL';--> statement-breakpoint

-- Seed: education systems, stages and grades. The Super Admin can rename, reorder, deactivate
-- and add more.
INSERT INTO "education_systems" ("code", "name_ar", "name_en", "sort_order")
  VALUES ('GENERAL', 'التعليم العام', 'General education', 1);--> statement-breakpoint
INSERT INTO "education_stages" ("system_id", "code", "name_ar", "name_en", "sort_order")
  SELECT "id", 'KINDERGARTEN', 'رياض الأطفال', 'Kindergarten', 1 FROM "education_systems" WHERE "code" = 'GENERAL';--> statement-breakpoint
INSERT INTO "grade_levels" ("stage_id", "code", "name_ar", "name_en", "sort_order")
  SELECT st."id", v.code, v.name_ar, v.name_en, v.sort_order
  FROM "education_stages" st JOIN "education_systems" sy ON sy."id" = st."system_id"
  CROSS JOIN (VALUES
    ('KG_1', 'KG1 - المستوى الأول', 'KG 1', 1),
    ('KG_2', 'KG2 - المستوى الثاني', 'KG 2', 2)
  ) AS v(code, name_ar, name_en, sort_order)
  WHERE sy."code" = 'GENERAL' AND st."code" = 'KINDERGARTEN';--> statement-breakpoint
INSERT INTO "education_stages" ("system_id", "code", "name_ar", "name_en", "sort_order")
  SELECT "id", 'PRIMARY', 'المرحلة الابتدائية', 'Primary', 2 FROM "education_systems" WHERE "code" = 'GENERAL';--> statement-breakpoint
INSERT INTO "grade_levels" ("stage_id", "code", "name_ar", "name_en", "sort_order")
  SELECT st."id", v.code, v.name_ar, v.name_en, v.sort_order
  FROM "education_stages" st JOIN "education_systems" sy ON sy."id" = st."system_id"
  CROSS JOIN (VALUES
    ('GRADE_1', 'الصف الأول الابتدائي', '1st Primary', 1),
    ('GRADE_2', 'الصف الثاني الابتدائي', '2nd Primary', 2),
    ('GRADE_3', 'الصف الثالث الابتدائي', '3rd Primary', 3),
    ('GRADE_4', 'الصف الرابع الابتدائي', '4th Primary', 4),
    ('GRADE_5', 'الصف الخامس الابتدائي', '5th Primary', 5),
    ('GRADE_6', 'الصف السادس الابتدائي', '6th Primary', 6)
  ) AS v(code, name_ar, name_en, sort_order)
  WHERE sy."code" = 'GENERAL' AND st."code" = 'PRIMARY';--> statement-breakpoint
INSERT INTO "education_stages" ("system_id", "code", "name_ar", "name_en", "sort_order")
  SELECT "id", 'PREPARATORY', 'المرحلة الإعدادية', 'Preparatory', 3 FROM "education_systems" WHERE "code" = 'GENERAL';--> statement-breakpoint
INSERT INTO "grade_levels" ("stage_id", "code", "name_ar", "name_en", "sort_order")
  SELECT st."id", v.code, v.name_ar, v.name_en, v.sort_order
  FROM "education_stages" st JOIN "education_systems" sy ON sy."id" = st."system_id"
  CROSS JOIN (VALUES
    ('GRADE_1', 'الصف الأول الإعدادي', '1st Preparatory', 1),
    ('GRADE_2', 'الصف الثاني الإعدادي', '2nd Preparatory', 2),
    ('GRADE_3', 'الصف الثالث الإعدادي', '3rd Preparatory', 3)
  ) AS v(code, name_ar, name_en, sort_order)
  WHERE sy."code" = 'GENERAL' AND st."code" = 'PREPARATORY';--> statement-breakpoint
INSERT INTO "education_stages" ("system_id", "code", "name_ar", "name_en", "sort_order")
  SELECT "id", 'SECONDARY', 'المرحلة الثانوية', 'Secondary', 4 FROM "education_systems" WHERE "code" = 'GENERAL';--> statement-breakpoint
INSERT INTO "grade_levels" ("stage_id", "code", "name_ar", "name_en", "sort_order")
  SELECT st."id", v.code, v.name_ar, v.name_en, v.sort_order
  FROM "education_stages" st JOIN "education_systems" sy ON sy."id" = st."system_id"
  CROSS JOIN (VALUES
    ('GRADE_1', 'الصف الأول الثانوي', '1st Secondary', 1),
    ('GRADE_2', 'الصف الثاني الثانوي', '2nd Secondary', 2),
    ('GRADE_3', 'الصف الثالث الثانوي', '3rd Secondary', 3)
  ) AS v(code, name_ar, name_en, sort_order)
  WHERE sy."code" = 'GENERAL' AND st."code" = 'SECONDARY';--> statement-breakpoint
INSERT INTO "education_systems" ("code", "name_ar", "name_en", "sort_order")
  VALUES ('AZHAR', 'التعليم الأزهري', 'Al-Azhar education', 2);--> statement-breakpoint
INSERT INTO "education_stages" ("system_id", "code", "name_ar", "name_en", "sort_order")
  SELECT "id", 'PRIMARY', 'المرحلة الابتدائية', 'Primary', 1 FROM "education_systems" WHERE "code" = 'AZHAR';--> statement-breakpoint
INSERT INTO "grade_levels" ("stage_id", "code", "name_ar", "name_en", "sort_order")
  SELECT st."id", v.code, v.name_ar, v.name_en, v.sort_order
  FROM "education_stages" st JOIN "education_systems" sy ON sy."id" = st."system_id"
  CROSS JOIN (VALUES
    ('GRADE_1', 'الصف الأول الابتدائي الأزهري', '1st Primary (Azhar)', 1),
    ('GRADE_2', 'الصف الثاني الابتدائي الأزهري', '2nd Primary (Azhar)', 2),
    ('GRADE_3', 'الصف الثالث الابتدائي الأزهري', '3rd Primary (Azhar)', 3),
    ('GRADE_4', 'الصف الرابع الابتدائي الأزهري', '4th Primary (Azhar)', 4),
    ('GRADE_5', 'الصف الخامس الابتدائي الأزهري', '5th Primary (Azhar)', 5),
    ('GRADE_6', 'الصف السادس الابتدائي الأزهري', '6th Primary (Azhar)', 6)
  ) AS v(code, name_ar, name_en, sort_order)
  WHERE sy."code" = 'AZHAR' AND st."code" = 'PRIMARY';--> statement-breakpoint
INSERT INTO "education_stages" ("system_id", "code", "name_ar", "name_en", "sort_order")
  SELECT "id", 'PREPARATORY', 'المرحلة الإعدادية', 'Preparatory', 2 FROM "education_systems" WHERE "code" = 'AZHAR';--> statement-breakpoint
INSERT INTO "grade_levels" ("stage_id", "code", "name_ar", "name_en", "sort_order")
  SELECT st."id", v.code, v.name_ar, v.name_en, v.sort_order
  FROM "education_stages" st JOIN "education_systems" sy ON sy."id" = st."system_id"
  CROSS JOIN (VALUES
    ('GRADE_1', 'الصف الأول الإعدادي الأزهري', '1st Preparatory (Azhar)', 1),
    ('GRADE_2', 'الصف الثاني الإعدادي الأزهري', '2nd Preparatory (Azhar)', 2),
    ('GRADE_3', 'الصف الثالث الإعدادي الأزهري', '3rd Preparatory (Azhar)', 3)
  ) AS v(code, name_ar, name_en, sort_order)
  WHERE sy."code" = 'AZHAR' AND st."code" = 'PREPARATORY';--> statement-breakpoint
INSERT INTO "education_stages" ("system_id", "code", "name_ar", "name_en", "sort_order")
  SELECT "id", 'SECONDARY', 'المرحلة الثانوية', 'Secondary', 3 FROM "education_systems" WHERE "code" = 'AZHAR';--> statement-breakpoint
INSERT INTO "grade_levels" ("stage_id", "code", "name_ar", "name_en", "sort_order")
  SELECT st."id", v.code, v.name_ar, v.name_en, v.sort_order
  FROM "education_stages" st JOIN "education_systems" sy ON sy."id" = st."system_id"
  CROSS JOIN (VALUES
    ('GRADE_1', 'الصف الأول الثانوي الأزهري', '1st Secondary (Azhar)', 1),
    ('GRADE_2', 'الصف الثاني الثانوي الأزهري', '2nd Secondary (Azhar)', 2),
    ('GRADE_3', 'الصف الثالث الثانوي الأزهري', '3rd Secondary (Azhar)', 3)
  ) AS v(code, name_ar, name_en, sort_order)
  WHERE sy."code" = 'AZHAR' AND st."code" = 'SECONDARY';--> statement-breakpoint
INSERT INTO "education_systems" ("code", "name_ar", "name_en", "sort_order")
  VALUES ('EGYPTIAN_BACCALAUREATE', 'البكالوريا المصرية', 'Egyptian Baccalaureate', 3);--> statement-breakpoint
INSERT INTO "education_stages" ("system_id", "code", "name_ar", "name_en", "sort_order")
  SELECT "id", 'SECONDARY', 'المرحلة الثانوية', 'Secondary', 1 FROM "education_systems" WHERE "code" = 'EGYPTIAN_BACCALAUREATE';--> statement-breakpoint
INSERT INTO "grade_levels" ("stage_id", "code", "name_ar", "name_en", "sort_order")
  SELECT st."id", v.code, v.name_ar, v.name_en, v.sort_order
  FROM "education_stages" st JOIN "education_systems" sy ON sy."id" = st."system_id"
  CROSS JOIN (VALUES
    ('GRADE_1', 'الصف الأول الثانوي', '1st Secondary', 1),
    ('GRADE_2', 'الصف الثاني الثانوي', '2nd Secondary', 2),
    ('GRADE_3', 'الصف الثالث الثانوي', '3rd Secondary', 3)
  ) AS v(code, name_ar, name_en, sort_order)
  WHERE sy."code" = 'EGYPTIAN_BACCALAUREATE' AND st."code" = 'SECONDARY';--> statement-breakpoint
INSERT INTO "education_systems" ("code", "name_ar", "name_en", "sort_order")
  VALUES ('BRITISH', 'النظام البريطاني (IGCSE)', 'British (IGCSE)', 4);--> statement-breakpoint
INSERT INTO "education_stages" ("system_id", "code", "name_ar", "name_en", "sort_order")
  SELECT "id", 'PRIMARY', 'المرحلة الابتدائية', 'Primary', 1 FROM "education_systems" WHERE "code" = 'BRITISH';--> statement-breakpoint
INSERT INTO "grade_levels" ("stage_id", "code", "name_ar", "name_en", "sort_order")
  SELECT st."id", v.code, v.name_ar, v.name_en, v.sort_order
  FROM "education_stages" st JOIN "education_systems" sy ON sy."id" = st."system_id"
  CROSS JOIN (VALUES
    ('YEAR_1', 'السنة 1', 'Year 1', 1),
    ('YEAR_2', 'السنة 2', 'Year 2', 2),
    ('YEAR_3', 'السنة 3', 'Year 3', 3),
    ('YEAR_4', 'السنة 4', 'Year 4', 4),
    ('YEAR_5', 'السنة 5', 'Year 5', 5),
    ('YEAR_6', 'السنة 6', 'Year 6', 6)
  ) AS v(code, name_ar, name_en, sort_order)
  WHERE sy."code" = 'BRITISH' AND st."code" = 'PRIMARY';--> statement-breakpoint
INSERT INTO "education_stages" ("system_id", "code", "name_ar", "name_en", "sort_order")
  SELECT "id", 'LOWER_SECONDARY', 'المرحلة الإعدادية', 'Lower secondary', 2 FROM "education_systems" WHERE "code" = 'BRITISH';--> statement-breakpoint
INSERT INTO "grade_levels" ("stage_id", "code", "name_ar", "name_en", "sort_order")
  SELECT st."id", v.code, v.name_ar, v.name_en, v.sort_order
  FROM "education_stages" st JOIN "education_systems" sy ON sy."id" = st."system_id"
  CROSS JOIN (VALUES
    ('YEAR_7', 'السنة 7', 'Year 7', 1),
    ('YEAR_8', 'السنة 8', 'Year 8', 2),
    ('YEAR_9', 'السنة 9', 'Year 9', 3)
  ) AS v(code, name_ar, name_en, sort_order)
  WHERE sy."code" = 'BRITISH' AND st."code" = 'LOWER_SECONDARY';--> statement-breakpoint
INSERT INTO "education_stages" ("system_id", "code", "name_ar", "name_en", "sort_order")
  SELECT "id", 'IGCSE', 'IGCSE / O Level', 'IGCSE / O Level', 3 FROM "education_systems" WHERE "code" = 'BRITISH';--> statement-breakpoint
INSERT INTO "grade_levels" ("stage_id", "code", "name_ar", "name_en", "sort_order")
  SELECT st."id", v.code, v.name_ar, v.name_en, v.sort_order
  FROM "education_stages" st JOIN "education_systems" sy ON sy."id" = st."system_id"
  CROSS JOIN (VALUES
    ('YEAR_10', 'السنة 10', 'Year 10', 1),
    ('YEAR_11', 'السنة 11', 'Year 11', 2)
  ) AS v(code, name_ar, name_en, sort_order)
  WHERE sy."code" = 'BRITISH' AND st."code" = 'IGCSE';--> statement-breakpoint
INSERT INTO "education_stages" ("system_id", "code", "name_ar", "name_en", "sort_order")
  SELECT "id", 'A_LEVEL', 'AS / A Level', 'AS / A Level', 4 FROM "education_systems" WHERE "code" = 'BRITISH';--> statement-breakpoint
INSERT INTO "grade_levels" ("stage_id", "code", "name_ar", "name_en", "sort_order")
  SELECT st."id", v.code, v.name_ar, v.name_en, v.sort_order
  FROM "education_stages" st JOIN "education_systems" sy ON sy."id" = st."system_id"
  CROSS JOIN (VALUES
    ('YEAR_12', 'السنة 12', 'Year 12', 1),
    ('YEAR_13', 'السنة 13', 'Year 13', 2)
  ) AS v(code, name_ar, name_en, sort_order)
  WHERE sy."code" = 'BRITISH' AND st."code" = 'A_LEVEL';--> statement-breakpoint
INSERT INTO "education_systems" ("code", "name_ar", "name_en", "sort_order")
  VALUES ('AMERICAN', 'النظام الأمريكي', 'American', 5);--> statement-breakpoint
INSERT INTO "education_stages" ("system_id", "code", "name_ar", "name_en", "sort_order")
  SELECT "id", 'ELEMENTARY', 'المرحلة الابتدائية', 'Elementary', 1 FROM "education_systems" WHERE "code" = 'AMERICAN';--> statement-breakpoint
INSERT INTO "grade_levels" ("stage_id", "code", "name_ar", "name_en", "sort_order")
  SELECT st."id", v.code, v.name_ar, v.name_en, v.sort_order
  FROM "education_stages" st JOIN "education_systems" sy ON sy."id" = st."system_id"
  CROSS JOIN (VALUES
    ('GRADE_1', 'الصف 1', 'Grade 1', 1),
    ('GRADE_2', 'الصف 2', 'Grade 2', 2),
    ('GRADE_3', 'الصف 3', 'Grade 3', 3),
    ('GRADE_4', 'الصف 4', 'Grade 4', 4),
    ('GRADE_5', 'الصف 5', 'Grade 5', 5)
  ) AS v(code, name_ar, name_en, sort_order)
  WHERE sy."code" = 'AMERICAN' AND st."code" = 'ELEMENTARY';--> statement-breakpoint
INSERT INTO "education_stages" ("system_id", "code", "name_ar", "name_en", "sort_order")
  SELECT "id", 'MIDDLE', 'المرحلة المتوسطة', 'Middle school', 2 FROM "education_systems" WHERE "code" = 'AMERICAN';--> statement-breakpoint
INSERT INTO "grade_levels" ("stage_id", "code", "name_ar", "name_en", "sort_order")
  SELECT st."id", v.code, v.name_ar, v.name_en, v.sort_order
  FROM "education_stages" st JOIN "education_systems" sy ON sy."id" = st."system_id"
  CROSS JOIN (VALUES
    ('GRADE_6', 'الصف 6', 'Grade 6', 1),
    ('GRADE_7', 'الصف 7', 'Grade 7', 2),
    ('GRADE_8', 'الصف 8', 'Grade 8', 3)
  ) AS v(code, name_ar, name_en, sort_order)
  WHERE sy."code" = 'AMERICAN' AND st."code" = 'MIDDLE';--> statement-breakpoint
INSERT INTO "education_stages" ("system_id", "code", "name_ar", "name_en", "sort_order")
  SELECT "id", 'HIGH', 'المرحلة الثانوية', 'High school', 3 FROM "education_systems" WHERE "code" = 'AMERICAN';--> statement-breakpoint
INSERT INTO "grade_levels" ("stage_id", "code", "name_ar", "name_en", "sort_order")
  SELECT st."id", v.code, v.name_ar, v.name_en, v.sort_order
  FROM "education_stages" st JOIN "education_systems" sy ON sy."id" = st."system_id"
  CROSS JOIN (VALUES
    ('GRADE_9', 'الصف 9', 'Grade 9', 1),
    ('GRADE_10', 'الصف 10', 'Grade 10', 2),
    ('GRADE_11', 'الصف 11', 'Grade 11', 3),
    ('GRADE_12', 'الصف 12', 'Grade 12', 4)
  ) AS v(code, name_ar, name_en, sort_order)
  WHERE sy."code" = 'AMERICAN' AND st."code" = 'HIGH';--> statement-breakpoint

-- Seed: common subjects. Which grade studies which subject is set by the Super Admin.
INSERT INTO "subjects" ("code", "name_ar", "name_en", "sort_order") VALUES
  ('ARABIC', 'اللغة العربية', 'Arabic', 1),
  ('ENGLISH', 'اللغة الإنجليزية', 'English', 2),
  ('FRENCH', 'اللغة الفرنسية', 'French', 3),
  ('GERMAN', 'اللغة الألمانية', 'German', 4),
  ('ITALIAN', 'اللغة الإيطالية', 'Italian', 5),
  ('SPANISH', 'اللغة الإسبانية', 'Spanish', 6),
  ('MATH', 'الرياضيات', 'Mathematics', 7),
  ('SCIENCE', 'العلوم', 'Science', 8),
  ('PHYSICS', 'الفيزياء', 'Physics', 9),
  ('CHEMISTRY', 'الكيمياء', 'Chemistry', 10),
  ('BIOLOGY', 'الأحياء', 'Biology', 11),
  ('GEOLOGY', 'الجيولوجيا وعلوم البيئة', 'Geology and environmental science', 12),
  ('SOCIAL_STUDIES', 'الدراسات الاجتماعية', 'Social studies', 13),
  ('HISTORY', 'التاريخ', 'History', 14),
  ('GEOGRAPHY', 'الجغرافيا', 'Geography', 15),
  ('PHILOSOPHY', 'الفلسفة والمنطق', 'Philosophy and logic', 16),
  ('PSYCHOLOGY', 'علم النفس والاجتماع', 'Psychology and sociology', 17),
  ('CITIZENSHIP', 'التربية الوطنية', 'Citizenship', 18),
  ('ISLAMIC_STUDIES', 'التربية الدينية الإسلامية', 'Islamic studies', 19),
  ('CHRISTIAN_STUDIES', 'التربية الدينية المسيحية', 'Christian studies', 20),
  ('ICT', 'الحاسب الآلي وتكنولوجيا المعلومات', 'ICT and computing', 21),
  ('QURAN', 'القرآن الكريم', 'Holy Quran', 22),
  ('SHARIA', 'العلوم الشرعية', 'Sharia sciences', 23),
  ('ARABIC_SCIENCES', 'العلوم العربية', 'Arabic sciences', 24),
  ('ECONOMICS', 'الاقتصاد', 'Economics', 25),
  ('BUSINESS', 'إدارة الأعمال', 'Business studies', 26),
  ('ACCOUNTING', 'المحاسبة', 'Accounting', 27);--> statement-breakpoint

-- Seed: the current academic year.
INSERT INTO "academic_years" ("label", "starts_on", "ends_on", "is_current")
  VALUES ('2026/2027', '2026-09-01', '2027-08-31', true);
