-- A file kept from an email was filed under the year the email arrived. It belongs to the year of its own date,
-- unless a person chose its year or a claim already uses it.
UPDATE "documents" d SET "year" = extract(year from d."document_date")::int
WHERE d."document_date" IS NOT NULL
  AND extract(year from d."document_date")::int BETWEEN 2023 AND d."year" - 1
  AND NOT ('year' = ANY(d."typed_fields"))
  AND d."binned_at" IS NULL
  AND EXISTS (SELECT 1 FROM "mail_finds" f WHERE d."id" = ANY(f."document_ids"))
  AND NOT EXISTS (SELECT 1 FROM "document_links" l WHERE l."document_id" = d."id" AND l."claim_id" IS NOT NULL);
