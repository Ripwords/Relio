CREATE TABLE "mail_years" (
	"mailbox_id" uuid NOT NULL,
	"year" integer NOT NULL,
	"folders" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"reached_on" date,
	"done_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "mail_years_mailbox_id_year_pk" PRIMARY KEY("mailbox_id","year")
);
--> statement-breakpoint
ALTER TABLE "mail_years" ADD CONSTRAINT "mail_years_mailbox_id_mailboxes_id_fk" FOREIGN KEY ("mailbox_id") REFERENCES "public"."mailboxes"("id") ON DELETE cascade ON UPDATE no action;