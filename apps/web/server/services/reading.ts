import { eq } from 'drizzle-orm'
import type { Db } from '../../db/client'
import { documentLinks, documents } from '../../db/schema'
import type { AskModel } from '../lib/ask-model'
import { readFile, toJpeg, type FileContents } from '../lib/read-file'
import { invoiceUrlIn, realDate, receiptDetails, senFrom } from '../lib/receipt-text'
import { addClaim } from './claims'
import { found, yearOf } from './common'
import { openDocument, updateDocument, type DocumentPatch, type Vault } from './documents'
import { claimChoices } from './year'

const rowOf = async (db: Db, id: string) => found((await db.select().from(documents).where(eq(documents.id, id)))[0], 'document')

/** Reads what it can on this server. Nothing leaves it, and a file that cannot be read is still kept. */
export async function readDocument(db: Db, vault: Vault, id: string, today: string): Promise<void> {
  const row = await rowOf(db, id)
  const { bytes, mime } = await openDocument(db, vault, id)
  let contents: FileContents
  try { contents = await readFile(bytes, mime) }
  catch (error) {
    // The error's name only: its message can carry text from the document.
    console.warn(`documents: a file could not be read (${error instanceof Error ? error.name : 'unknown'})`)
    return
  }
  const details = receiptDetails(contents.text, today)
  const patch: DocumentPatch = {
    totalSen: row.totalSen ?? details.totalSen,
    documentDate: row.documentDate ?? details.documentDate,
    invoiceUrl: row.invoiceUrl ?? invoiceUrlIn(contents.codes),
  }
  const text = contents.text.trim()
  await updateDocument(db, vault, id, { ...patch, ...(text ? { readText: text } : {}), readBy: 'code' })
}

/** Sends one document to the provider, because the person asked. A relief it finds waits as a suggestion until it is confirmed. */
export async function readWithProvider(db: Db, vault: Vault, id: string, ask: AskModel, today: string): Promise<{ code: string | null }> {
  const row = await rowOf(db, id)
  const { bytes, mime } = await openDocument(db, vault, id)
  const reliefs = claimChoices(row.year)
  const answer = await ask(mime === 'image/heic' ? { bytes: await toJpeg(bytes), mime: 'image/jpeg', reliefs } : { bytes, mime, reliefs })

  const [, year, month, day] = /^(\d{4})-(\d{2})-(\d{2})$/.exec(answer.date ?? '') ?? []
  const date = year ? realDate(Number(year), Number(month), Number(day)) : null
  const read = {
    vendor: answer.vendor?.trim().slice(0, 120) || null,
    documentDate: date && date <= today ? date : null,
    totalSen: answer.currency === 'MYR' && answer.total ? senFrom(answer.total) || null : null,
  }
  // Details read by a machine may be replaced. Details a person typed are only added to.
  const typed = row.readBy === null
  const pick = <T>(now: T | null, next: T | null): T | null => typed ? now ?? next : next ?? now
  const documentDate = pick(row.documentDate, read.documentDate)
  const totalSen = pick(row.totalSen, read.totalSen)
  const kind = row.kind ?? answer.kind
  await updateDocument(db, vault, id, {
    vendor: pick(row.vendor, read.vendor),
    documentDate, totalSen, kind,
    readBy: 'provider',
  })
  const code = kind === 'receipt' ? reliefs.find(r => r.code === answer.reliefCode)?.code ?? null : null
  const used = await db.select({ id: documentLinks.id }).from(documentLinks).where(eq(documentLinks.documentId, id)).limit(1)
  const inYear = documentDate === null || yearOf(documentDate) === row.year
  if (code && totalSen && inYear && !used.length) {
    await addClaim(db, { personId: row.personId, year: row.year, code, amountSen: totalSen, claimant: null, status: 'suggested', documentIds: [id] })
  }
  return { code }
}
