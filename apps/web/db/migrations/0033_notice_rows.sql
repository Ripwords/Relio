ALTER TABLE "rule_notices" ADD COLUMN "changes" jsonb;--> statement-breakpoint
ALTER TABLE "rule_proposals" ADD COLUMN "notice_id" uuid;--> statement-breakpoint
ALTER TABLE "rule_proposals" ADD CONSTRAINT "rule_proposals_notice_id_rule_notices_id_fk" FOREIGN KEY ("notice_id") REFERENCES "public"."rule_notices"("id") ON DELETE set null ON UPDATE no action;