CREATE TABLE "mail_relooks" (
	"mailbox_id" uuid NOT NULL,
	"year" integer NOT NULL,
	"folders" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"done_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "mail_relooks_mailbox_id_year_pk" PRIMARY KEY("mailbox_id","year")
);
--> statement-breakpoint
CREATE TABLE "payer_answers" (
	"person_id" uuid NOT NULL,
	"payer_key" text NOT NULL,
	"payer_name" text NOT NULL,
	"what" text NOT NULL,
	"source_id" uuid,
	"is_regular" boolean,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payer_answers_person_id_payer_key_pk" PRIMARY KEY("person_id","payer_key")
);
--> statement-breakpoint
CREATE TABLE "transfers" (
	"document_id" uuid PRIMARY KEY NOT NULL,
	"reference" text,
	"account_last4" text,
	"what" text,
	"source_id" uuid,
	"decided_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "income_events" ADD COLUMN "document_id" uuid;--> statement-breakpoint
ALTER TABLE "mail_relooks" ADD CONSTRAINT "mail_relooks_mailbox_id_mailboxes_id_fk" FOREIGN KEY ("mailbox_id") REFERENCES "public"."mailboxes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payer_answers" ADD CONSTRAINT "payer_answers_person_id_people_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."people"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payer_answers" ADD CONSTRAINT "payer_answers_source_id_income_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."income_sources"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transfers" ADD CONSTRAINT "transfers_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."documents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transfers" ADD CONSTRAINT "transfers_source_id_income_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."income_sources"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "income_events" ADD CONSTRAINT "income_events_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."documents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "income_events_document" ON "income_events" USING btree ("document_id") WHERE "income_events"."document_id" is not null;--> statement-breakpoint
INSERT INTO "mail_relooks" ("mailbox_id", "year")
SELECT m."id", y FROM "mailboxes" m, generate_series(extract(year from m."since")::int, extract(year from (now() at time zone 'Asia/Kuala_Lumpur'))::int) AS y
UNION
SELECT "mailbox_id", "year" FROM "mail_years"
ON CONFLICT DO NOTHING;
