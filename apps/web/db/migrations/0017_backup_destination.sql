CREATE TABLE "backup_destination" (
	"only" boolean PRIMARY KEY DEFAULT true NOT NULL,
	"provider" text NOT NULL,
	"detail" text,
	"encrypted_settings" text NOT NULL,
	"connected_at" timestamp with time zone DEFAULT now() NOT NULL,
	"test_requested_at" timestamp with time zone,
	"tested_at" timestamp with time zone,
	"test_problem" text,
	CONSTRAINT "backup_destination_only" CHECK ("backup_destination"."only")
);
