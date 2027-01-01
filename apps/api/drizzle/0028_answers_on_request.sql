ALTER TABLE "exams" ALTER COLUMN "reveal" SET DATA TYPE text;--> statement-breakpoint
ALTER TABLE "exams" ALTER COLUMN "reveal" SET DEFAULT 'ON_REQUEST'::text;--> statement-breakpoint
-- D90: "right after submitting" becomes "when the student asks".
UPDATE "exams" SET "reveal" = 'ON_REQUEST' WHERE "reveal" = 'AFTER_SUBMIT';--> statement-breakpoint
DROP TYPE "public"."answer_reveal";--> statement-breakpoint
CREATE TYPE "public"."answer_reveal" AS ENUM('ON_REQUEST', 'AFTER_CLOSE', 'NEVER');--> statement-breakpoint
ALTER TABLE "exams" ALTER COLUMN "reveal" SET DEFAULT 'ON_REQUEST'::"public"."answer_reveal";--> statement-breakpoint
ALTER TABLE "exams" ALTER COLUMN "reveal" SET DATA TYPE "public"."answer_reveal" USING "reveal"::"public"."answer_reveal";--> statement-breakpoint
ALTER TABLE "exam_attempts" ADD COLUMN "answers_seen_at" timestamp with time zone;