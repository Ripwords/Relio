ALTER TABLE "documents" ADD COLUMN "typed_fields" text[] DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE "documents" DROP COLUMN "read_by";