ALTER TABLE "attempt_answers" ADD COLUMN "note" text;--> statement-breakpoint
ALTER TABLE "exams" ADD COLUMN "pass_percent" integer;--> statement-breakpoint
CREATE INDEX "attempt_answers_waiting" ON "attempt_answers" USING btree ("workspace_id","created_at") WHERE "attempt_answers"."earned" is null;--> statement-breakpoint
ALTER TABLE "exams" ADD CONSTRAINT "exams_pass" CHECK ("exams"."pass_percent" between 1 and 100);