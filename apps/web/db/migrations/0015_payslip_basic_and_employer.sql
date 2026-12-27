ALTER TABLE "document_pay" ADD COLUMN "basic_sen" bigint;--> statement-breakpoint
ALTER TABLE "document_pay" ADD COLUMN "employer_tax_no" text;--> statement-breakpoint
ALTER TABLE "document_pay" ADD COLUMN "employer_epf_no" text;--> statement-breakpoint
ALTER TABLE "document_pay" ADD COLUMN "details_read" boolean DEFAULT false NOT NULL;