-- M1.5b: a student reads their own lesson progress across teachers, for "continue where you
-- stopped" on the student home. Reading only; writing stays inside the teacher's workspace.
CREATE POLICY "lesson_progress_own_user" ON "lesson_progress" FOR SELECT TO edu_app
  USING ("user_id" = app_current_user_id());
