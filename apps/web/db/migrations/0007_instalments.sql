CREATE TABLE "instalments" (
	"person_id" uuid NOT NULL,
	"year" integer NOT NULL,
	"paid_sen" bigint NOT NULL,
	CONSTRAINT "instalments_person_id_year_pk" PRIMARY KEY("person_id","year"),
	CONSTRAINT "instalments_paid" CHECK ("instalments"."paid_sen" > 0)
);
--> statement-breakpoint
ALTER TABLE "instalments" ADD CONSTRAINT "instalments_person_id_people_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."people"("id") ON DELETE cascade ON UPDATE no action;