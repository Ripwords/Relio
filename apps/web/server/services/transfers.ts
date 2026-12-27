import { and, eq, inArray, isNotNull, isNull, ne } from 'drizzle-orm'
import { isError } from 'h3'
import type { Db } from '../../db/client'
import { documentLinks, documentRefusals, incomeEvents, incomeSources, payerAnswers, sourceYears, transfers, type TransferWhat } from '../../db/schema'
import { groupTransfers, isRead, sumOf, type PayerAnswer, type TransferGroup, type TransferItem } from '../../shared/transfers'
import { found, refuse, type Tx } from './common'
import { documentsById, documentsIn, type DocumentItem } from './documents'
import { addEvent, addSource, removeEvent } from './income'

/** What the person says money is. Side work with no `sourceId` is added as a new income called `name`. */
export interface Choice { what: TransferWhat, sourceId?: string | null, name?: string | null, isRegular?: boolean | null, isBusiness?: boolean | null }

const itemOf = (d: DocumentItem): TransferItem & { payerKey: string | null } => ({
  documentId: d.id, payer: d.vendor, payerKey: d.issuer?.key ?? null, amountSen: d.totalSen, date: d.documentDate,
  reference: d.transfer?.reference ?? null, accountLast4: d.transfer?.accountLast4 ?? null, what: d.transfer?.what ?? null, sourceId: d.transfer?.sourceId ?? null,
  copyOf: d.duplicateOf,
})

async function answersOf(db: Tx, personId: string): Promise<Map<string, PayerAnswer>> {
  // An income that was removed takes no more payments: the answer stands, and side work is added again under the payer's name.
  const rows = await db.select({ key: payerAnswers.payerKey, what: payerAnswers.what, sourceId: incomeSources.id, isRegular: payerAnswers.isRegular, isBusiness: payerAnswers.isBusiness, payerName: payerAnswers.payerName, sourceName: incomeSources.name })
    .from(payerAnswers).leftJoin(incomeSources, and(eq(incomeSources.id, payerAnswers.sourceId), isNull(incomeSources.removedAt))).where(eq(payerAnswers.personId, personId))
  return new Map(rows.map(({ key, what, sourceId, isRegular, isBusiness, payerName, sourceName }) => [key, { what, sourceId, sourceName: sourceName ?? (what === 'side' ? payerName : null), isRegular, isBusiness }]))
}

/** The money received that is filed under one year, by payer, with what the person said about each payer. Nothing here is income by itself. */
export async function listTransfers(db: Tx, personId: string, year: number, listed?: readonly DocumentItem[]): Promise<TransferGroup[]> {
  const items = (listed ?? await documentsIn(db, personId, year)).filter(d => d.kind === 'transfer' && !d.damaged).map(itemOf)
  return items.length ? groupTransfers(items, await answersOf(db, personId)) : []
}

export interface WaitingTransfers {
  count: number, sen: number, payers: number
  /** Payers nobody has said anything about yet, the unread one included. */
  unanswered: number
  /** The payer with the most money waiting, to name in one line. */
  largest: { payer: string | null, count: number, sen: number } | null
}

/** How much money received still waits for the person in one year. */
export async function waitingTransfers(db: Tx, personId: string, year: number, listed?: readonly DocumentItem[]): Promise<WaitingTransfers> {
  const groups = (await listTransfers(db, personId, year, listed)).filter(g => g.waiting.length)
  const [first] = groups
  return {
    count: groups.reduce((n, g) => n + g.waiting.length, 0), sen: groups.reduce((n, g) => n + sumOf(g.waiting), 0), payers: groups.length,
    unanswered: groups.filter(g => !g.answer).length,
    largest: first ? { payer: first.payer, count: first.waiting.length, sen: sumOf(first.waiting) } : null,
  }
}

/** Refuses an income that is not this person's, or not of the kind the answer needs. */
async function checkChoice(db: Tx, personId: string, { what, sourceId, name }: Choice): Promise<void> {
  if (what === 'none') return
  if (!sourceId) {
    if (what === 'job') throw refuse('Choose which job it is pay from.')
    if (!name?.trim()) throw refuse('Give the side work a name.')
    return
  }
  const [source] = await db.select().from(incomeSources).where(and(eq(incomeSources.id, sourceId), eq(incomeSources.personId, personId), isNull(incomeSources.removedAt)))
  if (found(source, 'income').kind !== (what === 'job' ? 'job' : 'side')) throw refuse(what === 'job' ? 'That income is not a job.' : 'That income is not side work.')
}

/**
 * Remembers what money from one payer is, so their later transfers are suggested the same way. It counts nothing: a transfer still
 * waits until it is accepted. Money whose payer could not be read has nobody to remember it for.
 */
export async function answerPayer(db: Db, personId: string, payerKey: string, payerName: string, choice: Choice): Promise<void> {
  if (!payerKey) throw refuse('The payer could not be read, so there is nobody to remember this for. Open the document and type who paid.')
  await checkChoice(db, personId, { ...choice, name: choice.name ?? payerName })
  const fresh = choice.what === 'side' && !choice.sourceId
  const values = {
    payerName: (choice.name?.trim() || payerName).slice(0, 120), what: choice.what, sourceId: choice.what === 'none' ? null : choice.sourceId ?? null,
    isRegular: fresh ? choice.isRegular ?? null : null, isBusiness: fresh && choice.isRegular === true ? choice.isBusiness ?? null : null,
  }
  await db.insert(payerAnswers).values({ personId, payerKey, ...values }).onConflictDoUpdate({ target: [payerAnswers.personId, payerAnswers.payerKey], set: values })
}

/** Their transfers are asked about again. What was already accepted stays as it is. */
export async function forgetPayer(db: Db, personId: string, payerKey: string): Promise<void> {
  await db.delete(payerAnswers).where(and(eq(payerAnswers.personId, personId), eq(payerAnswers.payerKey, payerKey)))
}

/** `unread`: no amount or day. `copy`: it looks like a notice that is already counted. `noAnswer`: nobody said what its payer is. `noRules`: its year has no tax rules. */
export type LeftReason = 'unread' | 'copy' | 'noAnswer' | 'noRules'
export interface Accepted {
  accepted: { documentId: string, what: TransferWhat, sourceId: string | null }[]
  left: { documentId: string, reason: LeftReason }[]
  /** The incomes this added, so that undoing it can take them away again. */
  made: string[]
}

/** Takes away what accepting these did: the payments, the proof attached to a job, and the answer on each. */
async function takeBack(tx: Tx, documentIds: readonly string[]): Promise<void> {
  if (!documentIds.length) return
  const events = await tx.select({ id: incomeEvents.id }).from(incomeEvents).where(inArray(incomeEvents.documentId, [...documentIds]))
  for (const { id } of events) await removeEvent(tx, id)
  await tx.delete(documentLinks).where(and(inArray(documentLinks.documentId, [...documentIds]), isNotNull(documentLinks.sourceId)))
  await tx.update(transfers).set({ what: null, sourceId: null, decidedAt: null }).where(inArray(transfers.documentId, [...documentIds]))
}

/**
 * Counts money received as what the person said it is, all in one step. Without `choice`, each transfer follows what was said about its
 * payer, and one that was already accepted is left exactly as it is. With `choice`, these transfers are that, whatever was said before:
 * this is how one is moved to another income or left out.
 * Side work gets a dated payment for each transfer. A job gets the document as proof and no money: its pay comes from pay lines,
 * payslips and the EA form, so a transfer of that same pay is never added on top. `none` counts nothing.
 * A notice that looks like one already counted is left out, so the same money is never counted twice.
 */
export async function acceptTransfers(db: Db, personId: string, documentIds: readonly string[], choice?: Choice): Promise<Accepted> {
  if (choice) await checkChoice(db, personId, choice)
  return db.transaction(async (tx) => {
    const items = (await documentsById(tx, personId, documentIds)).filter(d => d.kind === 'transfer' && !d.binnedAt).map(itemOf)
      .sort((a, b) => (a.date ?? '').localeCompare(b.date ?? '') || a.documentId.localeCompare(b.documentId))
    const answers = await answersOf(tx, personId)
    const counted = new Set((await tx.select({ id: incomeEvents.documentId }).from(incomeEvents).innerJoin(incomeSources, eq(incomeSources.id, incomeEvents.sourceId))
      .where(and(eq(incomeSources.personId, personId), isNotNull(incomeEvents.documentId)))).flatMap(e => e.id ?? []))
    const result: Accepted = { accepted: [], left: [], made: [] }
    /** The income added in this step for each payer, or for the choice itself. */
    const added = new Map<string, string>()
    for (const item of items) {
      const key = item.payerKey ?? ''
      const said: Choice | undefined = choice ?? (key ? answers.get(key) : undefined)
      // Pay from a job whose income was since removed has nothing to be proof for, so it is asked again.
      if (!said || (said.what === 'job' && !said.sourceId)) {
        result.left.push({ documentId: item.documentId, reason: 'noAnswer' })
        continue
      }
      if (!choice && item.what !== null) continue
      const leave = (reason: LeftReason): void => { result.left.push({ documentId: item.documentId, reason }) }
      if (said.what === 'side') {
        if (!isRead(item) || !item.amountSen || !item.date) { leave('unread'); continue }
        if (item.copyOf.some(id => counted.has(id) && id !== item.documentId)) { leave('copy'); continue }
      }
      if (item.what !== null) {
        await takeBack(tx, [item.documentId])
        counted.delete(item.documentId)
      }
      let sourceId = said.what === 'none' ? null : said.sourceId ?? added.get(choice ? '' : key) ?? null
      if (said.what === 'side' && item.amountSen && item.date) {
        try {
          if (!sourceId) {
            const name = (choice ? choice.name : answers.get(key)?.sourceName)?.trim() || item.payer || 'Side work'
            sourceId = (await addSource(tx as Db, { personId, kind: 'side', name: name.slice(0, 120), startDate: item.date, isRegular: said.isRegular ?? null, isBusiness: said.isBusiness ?? null })).id
            added.set(choice ? '' : key, sourceId)
            result.made.push(sourceId)
            if (!choice) await tx.update(payerAnswers).set({ sourceId }).where(and(eq(payerAnswers.personId, personId), eq(payerAnswers.payerKey, key)))
          }
          await addEvent(tx, sourceId, { kind: 'paid', date: item.date, amountSen: item.amountSen, label: item.reference, documentId: item.documentId })
        }
        catch (error) {
          // A day in a year without tax rules shows in no year, so it is not written.
          if (!isError(error)) throw error
          leave('noRules')
          continue
        }
        counted.add(item.documentId)
      }
      if (said.what === 'job' && sourceId) {
        // A notice is pay from one job: attached to another before, by hand, it moves here and is not proof for both.
        await tx.delete(documentLinks).where(and(eq(documentLinks.documentId, item.documentId), isNotNull(documentLinks.sourceId), ne(documentLinks.sourceId, sourceId)))
        await tx.insert(documentLinks).values({ documentId: item.documentId, sourceId }).onConflictDoNothing()
        // The person's own answer wins over an earlier "not this document".
        await tx.delete(documentRefusals).where(and(eq(documentRefusals.documentId, item.documentId), eq(documentRefusals.sourceId, sourceId)))
      }
      const decided = { what: said.what, sourceId, decidedAt: new Date() }
      await tx.insert(transfers).values({ documentId: item.documentId, ...decided }).onConflictDoUpdate({ target: transfers.documentId, set: decided })
      result.accepted.push({ documentId: item.documentId, what: said.what, sourceId })
    }
    return result
  })
}

/**
 * Undoes accepting: these transfers wait again and count for nothing. `made` is the incomes that accepting added: each goes too when
 * nothing else is on it, and what was said about its payer is kept for next time.
 */
export async function undoTransfers(db: Db, personId: string, documentIds: readonly string[], made: readonly string[] = []): Promise<void> {
  await db.transaction(async (tx) => {
    const own = (await documentsById(tx, personId, documentIds)).filter(d => d.kind === 'transfer').map(d => d.id)
    await takeBack(tx, own)
    for (const sourceId of made) {
      const [source] = await tx.select().from(incomeSources).where(and(eq(incomeSources.id, sourceId), eq(incomeSources.personId, personId))).for('update')
      if (!source) continue
      const [event] = await tx.select({ id: incomeEvents.id }).from(incomeEvents).where(eq(incomeEvents.sourceId, sourceId)).limit(1)
      const [total] = await tx.select({ year: sourceYears.year }).from(sourceYears).where(and(eq(sourceYears.sourceId, sourceId), isNotNull(sourceYears.totalSen))).limit(1)
      if (event || total) continue
      // Removing an income forgets the payers that point at it, so they are let go of first.
      await tx.update(payerAnswers).set({ sourceId: null }).where(eq(payerAnswers.sourceId, sourceId))
      await tx.delete(incomeSources).where(eq(incomeSources.id, sourceId))
    }
  })
}
