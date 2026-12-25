CREATE TABLE "ai_services" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"address" text,
	"encrypted_key" text NOT NULL,
	"key_ending" text NOT NULL,
	"model" text NOT NULL,
	"reads_photos" boolean NOT NULL,
	"in_use" boolean NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "ai_services_one_in_use" ON "ai_services" USING btree ("in_use") WHERE "ai_services"."in_use";