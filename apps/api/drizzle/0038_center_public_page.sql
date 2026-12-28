ALTER TABLE "workspace_members" ADD COLUMN "public_hidden" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "workspace_members" ADD COLUMN "public_position" smallint;--> statement-breakpoint
ALTER TABLE "study_groups" ADD COLUMN "listed" boolean DEFAULT true NOT NULL;