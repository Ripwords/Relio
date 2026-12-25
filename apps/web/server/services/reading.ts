import { eq } from 'drizzle-orm'
import type { Db } from '../../db/client'
import { documentLinks, documents, type TypedField } from '../../db/schema'
import type { AskModel } from '../lib/ask-model'
import { photoForReader } from '../lib/photo'
import { readFile, type FileContents } from '../lib/read-file'
import { invoiceUrlIn, realDate, receiptDetails, senFrom } from '../lib/receipt-text'
import { addClaim } from './claims'
import { found, yearOf } from './common'
import { lockDocument, openDocument, updateDocument, type Vault } from './documents'
import { claimChoices } from './year'

const rowOf = async (db: Db, id: string) => found((await db.select().from(documents).where(eq(documents.id, id)))[0], 'document')

/** Reads what it can on this server. Nothing leaves it, and a file that cannot be read is still kept. */
export async function readDocument(db: Db, vault: Vault, id: string, today: string): Promise<void> {
  const { bytes, mime } = await openDocument(db, vault, id)
  let contents: FileContents
  try { contents = await readFile(bytes, mime) }
  catch (error) {
    // The error's name only: its message can carry text from the document.
    console.warn(`documents: a file could not be read (${error instanceof Error ? error.name : 'unknown'})`)
    return
  }
  const details = receiptDetails(contents.text, today)
  const text = contents.text.trim()
  await db.transaction(async (tx) => {
    const row = await lockDocument(tx, id)
    await updateDocument(tx, vault, id, {
      totalSen: row.totalSen ?? details.totalSen,
      documentDate: row.documentDate ?? details.documentDate,
      invoiceUrl: row.invoiceUrl ?? invoiceUrlIn(contents.codes),
      ...(text ? { readText: text } : {}),
    })
  })
}

/** Sends one document to the provider, because the person asked. A relief it finds waits as a suggestion until it is confirmed. */
export async function readWithProvider(db: Db, vault: Vault, id: string, ask: AskModel, today: string): Promise<{ code: string | null }> {
  const { bytes, mime } = await openDocument(db, vault, id)
  const reliefs = claimChoices((await rowOf(db, id)).year)
  const answer = await ask(mime === 'application/pdf' ? { bytes, mime, reliefs } : { bytes: await photoForReader(bytes, mime), mime: 'image/jpeg', reliefs })

  const [, year, month, day] = /^(\d{4})-(\d{2})-(\d{2})$/.exec(answer.date ?? '') ?? []
  const date = year ? realDate(Number(year), Number(month), Number(day)) : null
  const read = {
    vendor: answer.vendor?.trim().slice(0, 120) || null,
    documentDate: date && date <= today ? date : null,
    totalSen: answer.currency === 'MYR' && answer.total ? senFrom(answer.total) || null : null,
  }
  return db.transaction(async (tx) => {
    // The person may have changed the document while it was being read.
    const row = await lockDocument(tx, id)
    const pick = <T>(field: TypedField, now: T | null, next: T | null): T | null => row.typedFields.includes(field) ? now ?? next : next ?? now
    const documentDate = pick('documentDate', row.documentDate, read.documentDate)
    const totalSen = pick('totalSen', row.totalSen, read.totalSen)
    const kind = row.kind ?? answer.kind
    await updateDocument(tx, vault, id, { vendor: pick('vendor', row.vendor, read.vendor), documentDate, totalSen, kind })

    const code = kind === 'receipt' ? claimChoices(row.year).find(r => r.code === answer.reliefCode)?.code ?? null : null
    const used = await tx.select({ id: documentLinks.id }).from(documentLinks).where(eq(documentLinks.documentId, id)).limit(1)
    const inYear = documentDate === null || yearOf(documentDate) === row.year
    if (code && totalSen && inYear && !used.length && !row.binnedAt) {
      await addClaim(tx, { personId: row.personId, year: row.year, code, amountSen: totalSen, claimant: null, status: 'suggested', documentIds: [id] })
    }
    return { code }
  })
}
