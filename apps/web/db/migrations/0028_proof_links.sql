CREATE TABLE "document_refusals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"document_id" uuid NOT NULL,
	"claim_id" uuid,
	"source_id" uuid,
	"event_id" uuid,
	CONSTRAINT "document_refusal_target" CHECK (num_nonnulls("document_refusals"."claim_id", "document_refusals"."source_id", "document_refusals"."event_id") = 1)
);
--> statement-breakpoint
ALTER TABLE "document_links" DROP CONSTRAINT "document_link_target";--> statement-breakpoint
ALTER TABLE "document_links" ADD COLUMN "event_id" uuid;--> statement-breakpoint
ALTER TABLE "document_links" ADD COLUMN "auto" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "document_refusals" ADD CONSTRAINT "document_refusals_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."documents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_refusals" ADD CONSTRAINT "document_refusals_claim_id_claims_id_fk" FOREIGN KEY ("claim_id") REFERENCES "public"."claims"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_refusals" ADD CONSTRAINT "document_refusals_source_id_income_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."income_sources"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_refusals" ADD CONSTRAINT "document_refusals_event_id_income_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."income_events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "document_refusals_claim" ON "document_refusals" USING btree ("document_id","claim_id");--> statement-breakpoint
CREATE UNIQUE INDEX "document_refusals_source" ON "document_refusals" USING btree ("document_id","source_id");--> statement-breakpoint
CREATE UNIQUE INDEX "document_refusals_event" ON "document_refusals" USING btree ("document_id","event_id");--> statement-breakpoint
ALTER TABLE "document_links" ADD CONSTRAINT "document_links_event_id_income_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."income_events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "document_links_event" ON "document_links" USING btree ("document_id","event_id");--> statement-breakpoint
CREATE INDEX "document_links_event_id" ON "document_links" USING btree ("event_id");--> statement-breakpoint
ALTER TABLE "document_links" ADD CONSTRAINT "document_link_target" CHECK (num_nonnulls("document_links"."claim_id", "document_links"."source_id", "document_links"."event_id") = 1);