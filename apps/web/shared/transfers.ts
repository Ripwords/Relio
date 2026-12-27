import type { TransferWhat } from '../db/schema'

/** One notice of money received, as Records keeps it. Who paid, how much and when are the document's own details, which the person can correct. */
export interface TransferItem {
  documentId: string
  payer: string | null
  amountSen: number | null
  /** The day the money was credited. */
  date: string | null
  reference: string | null
  accountLast4: string | null
  /** What the person accepted it as. Null while it waits. */
  what: TransferWhat | null
  sourceId: string | null
  /** Other documents that look like the same notice kept twice. A copy is never counted beside the one it copies. */
  copyOf: string[]
}

/** What the person said money from one payer is. `sourceId` is null for `none`, and for side work that is added when the first transfer is accepted. */
export interface PayerAnswer { what: TransferWhat, sourceId: string | null, sourceName: string | null, isRegular: boolean | null, isBusiness: boolean | null }

/** The transfers of one payer in one year, with what the person said about that payer. */
export interface TransferGroup {
  /** One key however the payer's name is printed. Empty when no payer could be read: such transfers are asked about each time. */
  key: string
  payer: string | null
  transfers: TransferItem[]
  /** Those nobody has accepted yet. */
  waiting: TransferItem[]
  answer: PayerAnswer | null
}

export const UNKNOWN_PAYER = 'Payer not read'

/** What each choice is called, the same wherever it is offered or shown. */
export const WHAT_LABEL: Record<TransferWhat, string> = { side: 'Income from side work', job: 'Pay from a job', none: 'Not income' }

export const sumOf = (transfers: readonly Pick<TransferItem, 'amountSen'>[]): number => transfers.reduce((n, t) => n + (t.amountSen ?? 0), 0)

/** "6 transfers" in words, for a heading or a button. */
export const countOf = (n: number): string => `${n} ${n === 1 ? 'transfer' : 'transfers'}`

/** A transfer that can be counted as a payment: it has an amount above zero and a day. */
export const isRead = (t: Pick<TransferItem, 'amountSen' | 'date'>): boolean => !!t.amountSen && t.date !== null

/** Groups by payer, the largest waiting amount first, then by name. Transfers within a group are newest first. */
export function groupTransfers(items: readonly (TransferItem & { payerKey: string | null })[], answers: ReadonlyMap<string, PayerAnswer>): TransferGroup[] {
  const groups = [...Map.groupBy(items, t => t.payerKey ?? '')].map(([key, own]): TransferGroup => {
    const names = new Map<string, number>()
    for (const { payer } of own) if (payer) names.set(payer, (names.get(payer) ?? 0) + 1)
    const transfers = [...own].sort((a, b) => (b.date ?? '').localeCompare(a.date ?? '') || a.documentId.localeCompare(b.documentId)).map(({ payerKey: _, ...t }) => t)
    return {
      key, payer: [...names].reduce<[string, number] | null>((best, next) => !best || next[1] > best[1] ? next : best, null)?.[0] ?? null,
      transfers, waiting: transfers.filter(t => t.what === null), answer: key ? answers.get(key) ?? null : null,
    }
  })
  return groups.sort((a, b) => Number(b.waiting.length > 0) - Number(a.waiting.length > 0) || sumOf(b.waiting.length ? b.waiting : b.transfers) - sumOf(a.waiting.length ? a.waiting : a.transfers)
    || (a.payer ?? '\uFFFF').localeCompare(b.payer ?? '\uFFFF'))
}

/** The payments of one income that came from transfers, month by month, for a card that would otherwise list each one. */
export interface TransferMonth { month: number, sen: number, payments: { id: string, date: string, amountSen: number, label: string | null, documentId: string }[] }

export function transferMonths(events: readonly { id: string, kind: string, date: string, amountSen: number, label: string | null, documentId: string | null }[], year: number): TransferMonth[] {
  const months = new Map<number, TransferMonth>()
  for (const { id, kind, date, amountSen, label, documentId } of events) {
    if (kind !== 'paid' || !documentId || !date.startsWith(`${year}-`)) continue
    const month = Number(date.slice(5, 7))
    const into = months.get(month) ?? { month, sen: 0, payments: [] }
    into.sen += amountSen
    into.payments.push({ id, date, amountSen, label, documentId })
    months.set(month, into)
  }
  return [...months.values()].sort((a, b) => a.month - b.month)
}
