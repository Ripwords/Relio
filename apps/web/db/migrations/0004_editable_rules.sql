CREATE TABLE "rule_edits" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"year" integer NOT NULL,
	"target" text NOT NULL,
	"action" text NOT NULL,
	"value" jsonb,
	"base" jsonb,
	"parent" text,
	"source" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"undone_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "rule_proposals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"year" integer NOT NULL,
	"title" text NOT NULL,
	"url" text,
	"read_text" text NOT NULL,
	"proposals" jsonb NOT NULL,
	"sha256" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
DROP TABLE "rule_drafts" CASCADE;--> statement-breakpoint
CREATE INDEX "rule_edits_year" ON "rule_edits" USING btree ("year");--> statement-breakpoint
CREATE UNIQUE INDEX "rule_proposals_sha256" ON "rule_proposals" USING btree ("sha256");