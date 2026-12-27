import { and, eq, inArray, isNull } from 'drizzle-orm'
import { isError } from 'h3'
import type { Db } from '../../db/client'
import { documentPay, documentReadings, documents } from '../../db/schema'
import type { MissingFigure, ReadProblem, ServiceDetail } from '../../shared/read-problems'
import { REFUSED, ReadingFailed } from '../lib/ai-service'
import { refuse, type Tx } from './common'
import { lockDocument } from './documents'

/** How a reading ended without figures to keep. `problem` is null for a failure that is logged and not kept, such as a damaged file, which has its own notice. */
export interface ReadFailure {
  problem: ReadProblem | null
  detail: string | null
  /** For the log: where it stopped, and the class of the error. Never its message. */
  stage: string
  cause: string
}

/** Sorts an error thrown while reading into the kind of failure the person can act on. */
export function failureOf(error: unknown): ReadFailure {
  if (error instanceof ReadingFailed) {
    const { stage, cause } = error.at
    if (error.reason === 'textOnly') return { problem: 'scan', detail: null, stage, cause }
    if (error.reason === 'unreadable') return cause === REFUSED ? { problem: 'service', detail: 'refused' satisfies ServiceDetail, stage, cause } : { problem: 'unreadable', detail: null, stage, cause }
    return { problem: 'service', detail: error.reason satisfies ServiceDetail, stage, cause }
  }
  if (isError(error)) {
    if (error.statusCode === 423) return { problem: 'locked', detail: null, stage: 'lock', cause: 'PasswordException' }
    return { problem: null, detail: null, stage: error.statusCode === 409 ? 'file' : 'keep', cause: `H3Error ${error.statusCode}` }
  }
  return { problem: null, detail: null, stage: 'keep', cause: error instanceof Error ? error.name : 'unknown' }
}

interface ReadPay { form: 'EA' | 'payslip' | 'other', period: string | null, totalSen: number | null, pcbSen: number | null, epfSen: number | null, socsoSen: number | null }

/** What a reading that came back still lacks, for a document kept as income. Null when it has what a payslip or EA form is counted by, or is not income. */
export function shortfallOf({ kind, pay }: { kind: string, pay: ReadPay | null }): { problem: ReadProblem, detail: string | null } | null {
  if (kind !== 'income') return null
  const figures = pay ? [pay.totalSen, pay.pcbSen, pay.epfSen, pay.socsoSen].some(sen => sen !== null) : false
  if (!pay || (pay.form === 'other' && !figures)) return { problem: 'notPayslip', detail: null }
  const missing: MissingFigure[] = [...(pay.totalSen === null ? ['gross' as const] : []), ...(pay.form === 'payslip' && pay.period === null ? ['month' as const] : [])]
  return missing.length ? { problem: 'missing', detail: missing.join(',') } : null
}

/** One line for the server's log. The document's ID, the stage and the class of error only: never text, names or amounts. */
export const failureLog = (id: string, { problem, stage, cause }: ReadFailure): string =>
  `reading: document ${id} failed at ${stage} (${cause})${problem ? `: ${problem}` : ''}`

/** Keeps how the last reading ended, or forgets it once the document is read. What the person chose to leave stays left while it still is not a payslip. */
export async function noteReading(db: Tx, documentId: string, outcome: Pick<ReadFailure, 'problem' | 'detail'> | null): Promise<void> {
  if (!outcome?.problem) {
    if (outcome === null) await db.delete(documentReadings).where(eq(documentReadings.documentId, documentId))
    return
  }
  const [last] = await db.select().from(documentReadings).where(eq(documentReadings.documentId, documentId))
  if (last?.problem === 'left' && outcome.problem === 'notPayslip') return
  const row = { problem: outcome.problem, detail: outcome.detail, triedAt: new Date() }
  await db.insert(documentReadings).values({ documentId, ...row }).onConflictDoUpdate({ target: documentReadings.documentId, set: row })
}

/** Forgets a failure of one kind, once it no longer holds: a locked file that a saved password now opens. */
export async function clearReading(db: Tx, documentId: string, problem: ReadProblem): Promise<void> {
  await db.delete(documentReadings).where(and(eq(documentReadings.documentId, documentId), eq(documentReadings.problem, problem)))
}

export interface TypedPay {
  /** The month the pay is for, as YYYY-MM. */
  period: string
  grossSen: number
  basicSen: number | null
  pcbSen: number | null
  epfSen: number | null
  socsoSen: number | null
}

/**
 * Keeps the pay figures a person typed for a document that could not be read. They are kept where a reading keeps them, so the month
 * is counted from this document exactly as from one that was read. The document becomes proof of income if nobody said what it is.
 * Nothing lists it as unread while the figures stand.
 */
export async function typePay(db: Db, documentId: string, typed: TypedPay): Promise<void> {
  await db.transaction(async (tx) => {
    const row = await lockDocument(tx, documentId)
    if (row.binnedAt) throw refuse('This document is in the bin. Put it back first.')
    if (row.kind !== null && row.kind !== 'income') throw refuse('Only a payslip has pay figures. Change what this document is first.')
    if (row.kind === null) await tx.update(documents).set({ kind: 'income' }).where(eq(documents.id, documentId))
    const [last] = await tx.select().from(documentPay).where(eq(documentPay.documentId, documentId))
    const figures = {
      form: 'payslip' as const, period: typed.period, year: Number(typed.period.slice(0, 4)), employer: last?.employer ?? null,
      grossSen: typed.grossSen, basicSen: typed.basicSen, pcbSen: typed.pcbSen, epfSen: typed.epfSen, socsoSen: typed.socsoSen,
      employerTaxNo: last?.employerTaxNo ?? null, employerEpfNo: last?.employerEpfNo ?? null, detailsRead: true, readAt: new Date(), typed: true,
    }
    // Why the reading failed is kept, so that taking the figures away again brings back the same line and not another try.
    await tx.insert(documentPay).values({ documentId, ...figures }).onConflictDoUpdate({ target: documentPay.documentId, set: figures })
  })
}

/** Undo for typed figures: takes them away again. Figures a reading kept are not touched. */
export async function removeTypedPay(db: Db, documentId: string): Promise<void> {
  await db.delete(documentPay).where(and(eq(documentPay.documentId, documentId), eq(documentPay.typed, true)))
}

/** Says a document with no pay on it is fine as it is, or takes that back. Only for one a reading found not to be a payslip. */
export async function leaveUnread(db: Db, documentId: string, left: boolean): Promise<void> {
  const rows = await db.update(documentReadings).set({ problem: left ? 'left' : 'notPayslip' })
    .where(and(eq(documentReadings.documentId, documentId), inArray(documentReadings.problem, ['notPayslip', 'left']))).returning({ id: documentReadings.documentId })
  if (!rows.length) throw refuse('This document was read or changed since. Reload the page.', 409)
}

/** A person's income documents of a year with no pay figures, by why: the kind of failure of the last reading, or `untried`. One the person left as it is, is not among them. */
export async function unreadReasons(db: Tx, personId: string, year: number): Promise<Partial<Record<ReadProblem | 'untried', number>>> {
  const rows = await db.select({ problem: documentReadings.problem }).from(documents)
    .leftJoin(documentPay, eq(documentPay.documentId, documents.id)).leftJoin(documentReadings, eq(documentReadings.documentId, documents.id))
    .where(and(eq(documents.personId, personId), eq(documents.year, year), eq(documents.kind, 'income'), isNull(documents.binnedAt), isNull(documents.damagedAt), isNull(documentPay.documentId)))
  const counts: Partial<Record<ReadProblem | 'untried', number>> = {}
  for (const { problem } of rows) {
    if (problem === 'left') continue
    counts[problem ?? 'untried'] = (counts[problem ?? 'untried'] ?? 0) + 1
  }
  return counts
}
