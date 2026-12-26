CREATE TABLE "document_pay" (
	"document_id" uuid PRIMARY KEY NOT NULL,
	"form" text NOT NULL,
	"period" text,
	"year" integer NOT NULL,
	"employer" text,
	"gross_sen" bigint,
	"pcb_sen" bigint,
	"epf_sen" bigint,
	"socso_sen" bigint
);
--> statement-breakpoint
ALTER TABLE "document_pay" ADD CONSTRAINT "document_pay_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."documents"("id") ON DELETE cascade ON UPDATE no action;