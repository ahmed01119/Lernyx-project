CREATE TYPE "public"."lesson_visibility" AS ENUM('WITH_COURSE', 'SCHEDULED', 'HIDDEN');--> statement-breakpoint
ALTER TABLE "courses" ADD COLUMN "publish_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "lessons" ADD COLUMN "visibility" "lesson_visibility" DEFAULT 'WITH_COURSE' NOT NULL;--> statement-breakpoint
ALTER TABLE "lessons" ADD COLUMN "release_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "lessons" ADD COLUMN "is_free_preview" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "courses" ADD CONSTRAINT "courses_publish_at" CHECK (("courses"."status" = 'DRAFT') = ("courses"."publish_at" is null));--> statement-breakpoint
ALTER TABLE "lessons" ADD CONSTRAINT "lessons_release_at" CHECK (("lessons"."visibility" = 'SCHEDULED') = ("lessons"."release_at" is not null));