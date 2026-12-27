import { PGlite } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/pglite'
import { migrate } from 'drizzle-orm/pglite/migrator'
import type { Db } from '../db/client'
import * as schema from '../db/schema'

export async function testDb(): Promise<Db> {
  const db = drizzle(new PGlite(), { schema })
  await migrate(db, { migrationsFolder: './db/migrations' })
  return db
}

export async function emptyTables(db: Db): Promise<void> {
  await db.execute(`truncate people, person_years, instalments, prior_claims, child_years, income_sources, income_events, source_years,
    claims, documents, document_links, document_refusals, document_pay, document_readings, document_distinct, holds, filings, settings, deletion_log, retention_reviews, rule_notices, rule_edits, rule_proposals, ai_services,
    chats, chat_messages, income_suggestions, phone_keys, phone_links, phone_link_files, passkeys, mailboxes, mail_folders, mail_finds, mail_skips, mail_picks, file_passwords, backup_destination, transfers, payer_answers, mail_relooks, jobs cascade`)
}

export const RM = (n: number): number => Math.round(n * 100)
