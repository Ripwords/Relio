CREATE TABLE "mail_picks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"mailbox_id" uuid NOT NULL,
	"sender" text NOT NULL,
	"words" text,
	"what" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "mail_picks" ADD CONSTRAINT "mail_picks_mailbox_id_mailboxes_id_fk" FOREIGN KEY ("mailbox_id") REFERENCES "public"."mailboxes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "mail_picks_sender" ON "mail_picks" USING btree ("mailbox_id","sender");