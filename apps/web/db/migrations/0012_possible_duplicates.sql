CREATE TABLE "document_distinct" (
	"a" uuid NOT NULL,
	"b" uuid NOT NULL,
	CONSTRAINT "document_distinct_a_b_pk" PRIMARY KEY("a","b"),
	CONSTRAINT "document_distinct_order" CHECK ("document_distinct"."a" < "document_distinct"."b")
);
--> statement-breakpoint
ALTER TABLE "document_distinct" ADD CONSTRAINT "document_distinct_a_documents_id_fk" FOREIGN KEY ("a") REFERENCES "public"."documents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_distinct" ADD CONSTRAINT "document_distinct_b_documents_id_fk" FOREIGN KEY ("b") REFERENCES "public"."documents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "document_distinct_b" ON "document_distinct" USING btree ("b");