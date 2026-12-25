CREATE TABLE "child_years" (
	"child_id" uuid NOT NULL,
	"year" integer NOT NULL,
	"education" text,
	"is_disabled" boolean,
	"is_married" boolean,
	"income_exceeds_relief" boolean,
	"shares" jsonb DEFAULT '{}'::jsonb NOT NULL,
	CONSTRAINT "child_years_child_id_year_pk" PRIMARY KEY("child_id","year")
);
--> statement-breakpoint
CREATE TABLE "claims" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"person_id" uuid NOT NULL,
	"year" integer NOT NULL,
	"code" text NOT NULL,
	"amount_sen" bigint NOT NULL,
	"claimant" text,
	"child_id" uuid,
	"status" text NOT NULL,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "claim_amount" CHECK ("claims"."amount_sen" >= 0)
);
--> statement-breakpoint
CREATE TABLE "deletion_log" (
	"sha256" text PRIMARY KEY NOT NULL,
	"deleted_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "document_links" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"document_id" uuid NOT NULL,
	"claim_id" uuid,
	"source_id" uuid,
	CONSTRAINT "document_link_target" CHECK (("document_links"."claim_id" is null) <> ("document_links"."source_id" is null))
);
--> statement-breakpoint
CREATE TABLE "documents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"person_id" uuid NOT NULL,
	"year" integer NOT NULL,
	"sha256" text NOT NULL,
	"mime" text NOT NULL,
	"size_bytes" integer NOT NULL,
	"file_name" text NOT NULL,
	"kind" text,
	"vendor" text,
	"document_date" date,
	"total_sen" bigint,
	"read_text" text,
	"invoice_url" text,
	"read_by" text,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"binned_at" timestamp with time zone,
	"damaged_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "filings" (
	"person_id" uuid NOT NULL,
	"year" integer NOT NULL,
	"version" integer NOT NULL,
	"filed_on" date NOT NULL,
	"snapshot" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "filings_person_id_year_version_pk" PRIMARY KEY("person_id","year","version")
);
--> statement-breakpoint
CREATE TABLE "holds" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"person_id" uuid NOT NULL,
	"year" integer NOT NULL,
	"reason" text NOT NULL,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"released_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "income_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"source_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"date" date NOT NULL,
	"amount_sen" bigint NOT NULL,
	CONSTRAINT "income_amount" CHECK ("income_events"."amount_sen" >= 0)
);
--> statement-breakpoint
CREATE TABLE "income_sources" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"person_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"name" text NOT NULL,
	"start_date" date NOT NULL,
	"end_date" date,
	"is_regular" boolean,
	"one_off_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "income_dates" CHECK ("income_sources"."end_date" is null or "income_sources"."end_date" >= "income_sources"."start_date")
);
--> statement-breakpoint
CREATE TABLE "people" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"role" text NOT NULL,
	"birth_date" date,
	"gender" text,
	"spouse_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "person_years" (
	"person_id" uuid NOT NULL,
	"year" integer NOT NULL,
	"marital_status" text,
	"facts" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"property" jsonb DEFAULT '{}'::jsonb NOT NULL,
	CONSTRAINT "person_years_person_id_year_pk" PRIMARY KEY("person_id","year")
);
--> statement-breakpoint
CREATE TABLE "prior_claims" (
	"person_id" uuid NOT NULL,
	"code" text NOT NULL,
	"years" jsonb NOT NULL,
	CONSTRAINT "prior_claims_person_id_code_pk" PRIMARY KEY("person_id","code")
);
--> statement-breakpoint
CREATE TABLE "retention_reviews" (
	"asked_in" integer PRIMARY KEY NOT NULL,
	"answer" text NOT NULL,
	"answered_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "rule_drafts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"year" integer NOT NULL,
	"file_name" text NOT NULL,
	"sha256" text NOT NULL,
	"read_text" text NOT NULL,
	"changes" jsonb NOT NULL,
	"rejected" jsonb NOT NULL,
	"approved_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "rule_notices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"url" text NOT NULL,
	"title" text NOT NULL,
	"found_at" timestamp with time zone DEFAULT now() NOT NULL,
	"dismissed_at" timestamp with time zone,
	CONSTRAINT "rule_notices_url_unique" UNIQUE("url")
);
--> statement-breakpoint
CREATE TABLE "settings" (
	"key" text PRIMARY KEY NOT NULL,
	"value" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "source_years" (
	"source_id" uuid NOT NULL,
	"year" integer NOT NULL,
	"total_sen" bigint,
	"pcb_sen" bigint,
	"epf_sen" bigint,
	"socso_sen" bigint,
	CONSTRAINT "source_years_source_id_year_pk" PRIMARY KEY("source_id","year")
);
--> statement-breakpoint
ALTER TABLE "child_years" ADD CONSTRAINT "child_years_child_id_people_id_fk" FOREIGN KEY ("child_id") REFERENCES "public"."people"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "claims" ADD CONSTRAINT "claims_person_id_people_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."people"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "claims" ADD CONSTRAINT "claims_child_id_people_id_fk" FOREIGN KEY ("child_id") REFERENCES "public"."people"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_links" ADD CONSTRAINT "document_links_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."documents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_links" ADD CONSTRAINT "document_links_claim_id_claims_id_fk" FOREIGN KEY ("claim_id") REFERENCES "public"."claims"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_links" ADD CONSTRAINT "document_links_source_id_income_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."income_sources"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_person_id_people_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."people"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "filings" ADD CONSTRAINT "filings_person_id_people_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."people"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "holds" ADD CONSTRAINT "holds_person_id_people_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."people"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "income_events" ADD CONSTRAINT "income_events_source_id_income_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."income_sources"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "income_sources" ADD CONSTRAINT "income_sources_person_id_people_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."people"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "people" ADD CONSTRAINT "people_spouse_id_people_id_fk" FOREIGN KEY ("spouse_id") REFERENCES "public"."people"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "person_years" ADD CONSTRAINT "person_years_person_id_people_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."people"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prior_claims" ADD CONSTRAINT "prior_claims_person_id_people_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."people"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "source_years" ADD CONSTRAINT "source_years_source_id_income_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."income_sources"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "claims_person_year" ON "claims" USING btree ("person_id","year");--> statement-breakpoint
CREATE UNIQUE INDEX "document_links_claim" ON "document_links" USING btree ("document_id","claim_id");--> statement-breakpoint
CREATE UNIQUE INDEX "document_links_source" ON "document_links" USING btree ("document_id","source_id");--> statement-breakpoint
CREATE UNIQUE INDEX "documents_sha256" ON "documents" USING btree ("sha256");--> statement-breakpoint
CREATE INDEX "documents_year" ON "documents" USING btree ("person_id","year");--> statement-breakpoint
CREATE INDEX "holds_year" ON "holds" USING btree ("person_id","year");--> statement-breakpoint
CREATE INDEX "income_events_source" ON "income_events" USING btree ("source_id");--> statement-breakpoint
CREATE INDEX "income_sources_person" ON "income_sources" USING btree ("person_id");