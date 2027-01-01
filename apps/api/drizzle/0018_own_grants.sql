-- A student's own access across teachers, for "my courses and books" (M2.4a). Only outside a
-- workspace: inside one, queries must keep seeing that workspace's grants and no others, or a
-- student's access with another teacher would count in this one (plan limits, held courses).
CREATE POLICY "access_grants_own_user" ON "access_grants" FOR SELECT TO edu_app
  USING ("student_user_id" = app_current_user_id() AND app_current_workspace_id() IS NULL);
