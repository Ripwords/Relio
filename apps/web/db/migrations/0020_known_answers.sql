ALTER TABLE "claims" ADD COLUMN "answered_among" jsonb;--> statement-breakpoint
ALTER TABLE "claims" ADD COLUMN "who_kept" jsonb DEFAULT '[]'::jsonb NOT NULL;