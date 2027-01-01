ALTER TYPE "public"."ai_feature" ADD VALUE 'REPLIES';--> statement-breakpoint
ALTER TABLE "ai_settings" ADD COLUMN "reply_drafts" boolean DEFAULT false NOT NULL;