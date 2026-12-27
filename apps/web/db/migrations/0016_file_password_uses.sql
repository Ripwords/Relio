CREATE TABLE "file_password_uses" (
	"document_id" uuid PRIMARY KEY NOT NULL,
	"password_id" uuid NOT NULL
);
--> statement-breakpoint
ALTER TABLE "file_passwords" ADD COLUMN "last_used_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "file_passwords" ADD COLUMN "counted" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "file_passwords" ADD COLUMN "removed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "file_password_uses" ADD CONSTRAINT "file_password_uses_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."documents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "file_password_uses" ADD CONSTRAINT "file_password_uses_password_id_file_passwords_id_fk" FOREIGN KEY ("password_id") REFERENCES "public"."file_passwords"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "file_password_uses_password" ON "file_password_uses" USING btree ("password_id");--> statement-breakpoint
UPDATE "file_passwords" SET "counted" = false;
