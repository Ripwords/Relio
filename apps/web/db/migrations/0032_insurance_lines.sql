CREATE TABLE "document_premiums" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"document_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"label" text NOT NULL,
	"policy_no" text,
	"coverage_type" text,
	"kind" text NOT NULL,
	"insured" text,
	"amount_sen" bigint,
	"issued_to_other" boolean DEFAULT false NOT NULL,
	"chosen" text,
	"said" text,
	"offered" text,
	"claim_id" uuid
);
--> statement-breakpoint
CREATE TABLE "policy_answers" (
	"person_id" uuid NOT NULL,
	"policy_key" text NOT NULL,
	"pays" boolean NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "policy_answers_person_id_policy_key_pk" PRIMARY KEY("person_id","policy_key")
);
--> statement-breakpoint
ALTER TABLE "document_premiums" ADD CONSTRAINT "document_premiums_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."documents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_premiums" ADD CONSTRAINT "document_premiums_claim_id_claims_id_fk" FOREIGN KEY ("claim_id") REFERENCES "public"."claims"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "policy_answers" ADD CONSTRAINT "policy_answers_person_id_people_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."people"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "document_premiums_document" ON "document_premiums" USING btree ("document_id");--> statement-breakpoint
CREATE INDEX "document_premiums_claim" ON "document_premiums" USING btree ("claim_id");