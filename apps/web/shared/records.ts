import { TAX_OFFICE } from './issuer'

/** `transfer`: a notice of money received, such as a bank's credit advice. It is not income until the person says so. */
export type RecordKind = 'receipt' | 'income' | 'tax' | 'other' | 'transfer'
export type RecordRole = 'payslip' | 'ea' | 'taxPayment' | 'claimed' | 'toConfirm' | 'unusedReceipt' | 'other' | 'unsorted' | 'damaged' | 'transfer' | 'transferToSort'

interface Facts {
  kind: RecordKind | null
  damaged: boolean
  claims: readonly { status: 'suggested' | 'confirmed' }[]
  pay: { form: string } | null
  issuer: { key: string } | null
  /** For money received: what the person accepted it as, null until they have. Left out for anything else. */
  transfer?: { what: string | null } | null
}

/**
 * Proof of tax paid: marked as one, or sent by the tax office and not yet said to be anything else. Nobody has to sort those by hand.
 * What the person marked as a receipt or as income is that, and so is anything a claim uses.
 */
const isTaxPayment = ({ kind, claims, issuer }: Pick<Facts, 'kind' | 'claims' | 'issuer'>): boolean =>
  kind === 'tax' || ((kind === null || kind === 'other') && !claims.length && issuer?.key === TAX_OFFICE)

/** What a document is to the person: what it proves, or what it still needs from them. */
export function roleOf({ kind, damaged, claims, pay, issuer, transfer }: Facts): RecordRole {
  if (damaged) return 'damaged'
  if (kind === 'transfer') return transfer?.what ? 'transfer' : 'transferToSort'
  if (isTaxPayment({ kind, claims, issuer })) return 'taxPayment'
  if (kind === 'income') return pay?.form === 'EA' ? 'ea' : 'payslip'
  if (claims.some(c => c.status === 'suggested')) return 'toConfirm'
  if (claims.length) return 'claimed'
  return kind === null ? 'unsorted' : kind === 'other' ? 'other' : 'unusedReceipt'
}

const NEEDS: readonly RecordRole[] = ['toConfirm', 'unusedReceipt', 'unsorted', 'damaged', 'transferToSort']
/** Whether a document waits for the person to do something. */
export const needsYou = (role: RecordRole): boolean => NEEDS.includes(role)

export type RecordTab = 'needs' | 'all' | 'receipts' | 'payslips' | 'transfers' | 'tax' | 'other'
export interface Chip<T extends string = string> { value: T, label: string, count: number }
interface Listed extends Omit<Facts, 'pay'> { role: RecordRole, reliefs: readonly { code: string, name: string }[], duplicateOf: readonly string[] }

/** Whether a document is under "Needs you": it asks for something itself, or it may be kept twice. */
export const waitsForYou = ({ role, duplicateOf }: Pick<Listed, 'role' | 'duplicateOf'>): boolean => needsYou(role) || duplicateOf.length > 0

/** What a listed document asks of the person. A copy that may be kept twice is settled before anything else, unless the file is damaged and cannot be compared. */
export type RecordAsk = 'duplicate' | 'toConfirm' | 'unusedReceipt' | 'unsorted' | 'damaged' | 'transferToSort'
export function askOf({ role, duplicateOf }: Pick<Listed, 'role' | 'duplicateOf'>): RecordAsk | null {
  if (role === 'damaged') return 'damaged'
  if (duplicateOf.length) return 'duplicate'
  return role === 'toConfirm' || role === 'unusedReceipt' || role === 'unsorted' || role === 'transferToSort' ? role : null
}

/**
 * What waits in Records that Home has no list of its own for: receipts no relief uses, and documents that may be kept twice.
 * Each document is counted once, under what its row asks. One still to sort is on Home already, so it is in neither.
 */
export function waitingCounts(items: readonly Pick<Listed, 'role' | 'duplicateOf'>[]): { noRelief: number, duplicates: number } {
  const counts = { noRelief: 0, duplicates: 0 }
  for (const item of items) {
    const ask = askOf(item)
    if (ask === 'unusedReceipt') counts.noRelief++
    else if (ask === 'duplicate' && item.role !== 'unsorted') counts.duplicates++
  }
  return counts
}

/** The kind of paper it is, which damage does not change. Null until someone says. */
export function tabOf({ kind, claims, issuer }: Pick<Listed, 'kind' | 'claims' | 'issuer'>): Exclude<RecordTab, 'needs' | 'all'> | null {
  if (isTaxPayment({ kind, claims, issuer })) return 'tax'
  if (kind === 'income') return 'payslips'
  if (kind === 'transfer') return 'transfers'
  if (claims.length || kind === 'receipt') return 'receipts'
  return kind === 'other' ? 'other' : null
}

const under = (item: Listed, tab: RecordTab): boolean => tab === 'all' || (tab === 'needs' ? waitsForYou(item) : tabOf(item) === tab)

export function tabCounts(items: readonly Listed[]): Record<RecordTab, number> {
  const counts = { needs: 0, all: 0, receipts: 0, payslips: 0, transfers: 0, tax: 0, other: 0 }
  for (const item of items) for (const tab of TABS) if (under(item, tab.value)) counts[tab.value]++
  return counts
}

const TABS: readonly { value: RecordTab, label: string }[] = [
  { value: 'needs', label: 'Needs you' }, { value: 'all', label: 'All' }, { value: 'receipts', label: 'Receipts' },
  { value: 'payslips', label: 'Payslips' }, { value: 'transfers', label: 'Money received' }, { value: 'tax', label: 'Tax payments' }, { value: 'other', label: 'Other' },
]

/** The chips to show: what needs the person first, and nothing that would open an empty list unless it is where they are. */
export const tabChips = (counts: Record<RecordTab, number>, chosen: RecordTab): Chip<RecordTab>[] =>
  TABS.filter(t => t.value === 'all' || t.value === chosen || counts[t.value] > 0).map(t => ({ ...t, count: counts[t.value] }))

/** The chip the person pressed. Until they press one: what needs them, when anything does. */
export const activeTab = (picked: RecordTab | null, counts: Record<RecordTab, number>): RecordTab => picked ?? (counts.needs > 0 ? 'needs' : 'all')

/** Stands for the receipts no relief uses yet. No relief has this code. */
export const NO_RELIEF = 'none'

/** One chip for each relief the receipts are used for. Empty when there would be nothing to choose between. */
export function reliefChips(items: readonly Listed[]): Chip[] {
  const receipts = items.filter(i => tabOf(i) === 'receipts')
  const chips = new Map<string, Chip>()
  for (const { code, name } of receipts.flatMap(i => i.reliefs)) chips.set(code, { value: code, label: name, count: (chips.get(code)?.count ?? 0) + 1 })
  const unused = receipts.filter(i => !i.reliefs.length).length
  const all = [
    ...[...chips.values()].sort((a, b) => b.count - a.count || a.label.localeCompare(b.label)),
    ...(unused ? [{ value: NO_RELIEF, label: 'No relief yet', count: unused }] : []),
  ]
  return all.length > 1 ? all : []
}

/** What is under a chip. A relief narrows the receipts, and nothing else. */
export function filterRecords<T extends Listed>(items: readonly T[], tab: RecordTab, relief: string | null): T[] {
  return items.filter(item => under(item, tab) && (tab !== 'receipts' || underRelief(item, relief)))
}

/** What a document is called when nobody is named on it. */
export function whatOf({ kind, pay }: Pick<Facts, 'kind' | 'pay'>): string {
  if (kind === 'income') return pay?.form === 'EA' ? 'EA form' : pay?.form === 'other' ? 'Pay statement' : 'Payslip'
  return kind === null ? 'Document to sort' : { receipt: 'Receipt', tax: 'Tax payment', other: 'Document', transfer: 'Money received' }[kind]
}

const SPENT: readonly RecordRole[] = ['claimed', 'toConfirm', 'unusedReceipt']
/** A document that shows money spent: a receipt, used for a relief or not. */
export const isSpending = (role: RecordRole): boolean => SPENT.includes(role)

/** The share of the full height that the smallest month with any spending still gets, so one large month cannot hide it. */
export const MIN_BAR = 8

export interface MonthSpend {
  /** 1 for January. */
  month: number
  sen: number
  receipts: number
  /** Out of 100, against the month with the most. Zero only when nothing was spent. */
  height: number
}

type Spent = Pick<Listed, 'role' | 'reliefs'> & { documentDate: string | null, totalSen: number | null }
const underRelief = ({ reliefs }: Pick<Listed, 'reliefs'>, relief: string | null): boolean =>
  relief === null || (relief === NO_RELIEF ? !reliefs.length : reliefs.some(r => r.code === relief))

/** What the receipts of a year add up to in each month, by the date on them. One with no date, or dated in another year, is in no month. */
export function byMonth(items: readonly Spent[], year: number, relief: string | null): MonthSpend[] {
  const months = Array.from({ length: 12 }, (_, i) => ({ month: i + 1, sen: 0, receipts: 0 }))
  for (const item of items) {
    const [, dated, month] = /^(\d{4})-(\d{2})/.exec(item.documentDate ?? '') ?? []
    const bucket = Number(dated) === year ? months[Number(month) - 1] : undefined
    if (!bucket || !isSpending(item.role) || !underRelief(item, relief)) continue
    bucket.sen += item.totalSen ?? 0
    bucket.receipts++
  }
  const most = Math.max(...months.map(m => m.sen))
  return months.map(m => ({ ...m, height: m.sen > 0 ? Math.max(MIN_BAR, Math.round(m.sen / most * 100)) : 0 }))
}

/** The month a date is in, 1 for January, or null when it is in another year. */
export const monthIn = (date: string, year: number): number | null => date.startsWith(`${year}-`) ? Number(date.slice(5, 7)) : null

/** Where a row stands among the copies of one bill. */
export interface CopyMark {
  /** It is listed straight under another copy of the same bill. */
  follows: boolean
  /** How many copies its own notice names, itself included, on the row that asks about them. */
  copies: number | null
  /** The row with the count above it already asks about this one. */
  copy: boolean
}

/**
 * Lists the copies of one bill together, where the first of them is, so one bill is asked about once however many times it is kept.
 * `copies` is each document's own list, its `duplicateOf`, which can name documents that are not listed here.
 * Two lists can overlap without being the same, such as a bill paid every day, so nothing is merged: the first row that asks carries
 * the count of its own list, the same number its notice shows, and under it sit only rows that list names. A row left over starts
 * the next one. Every row is listed exactly once.
 * `asks` says whether a row asks which copy to keep: a damaged file asks for something else.
 */
export function besideCopies<T extends { key: string }>(rows: readonly T[], copies: ReadonlyMap<string, readonly string[]>, asks: (row: T) => boolean): { row: T, mark: CopyMark | null }[] {
  const listed: { row: T, mark: CopyMark | null }[] = []
  const placed = new Set<T>()
  const named = (by: T): Set<string> => new Set(copies.get(by.key))
  const place = (row: T, mark: CopyMark | null): void => {
    placed.add(row)
    listed.push({ row, mark })
  }
  for (const row of rows) {
    if (placed.has(row)) continue
    const own = named(row)
    if (!own.size) {
      place(row, null)
      continue
    }
    const under = rows.filter(other => other !== row && !placed.has(other) && own.has(other.key))
    if (asks(row)) {
      place(row, { follows: false, copies: own.size + 1, copy: false })
      for (const other of under) place(other, { follows: true, copies: null, copy: asks(other) })
      continue
    }
    // It asks for something else, so the count is on the first row under it that does ask, and is that row's own.
    place(row, { follows: false, copies: null, copy: false })
    const first = under.find(asks)
    const theirs = first ? named(first) : null
    for (const other of under) {
      if (other === first) place(other, { follows: true, copies: (theirs?.size ?? 0) + 1, copy: false })
      // One that asks too sits here only when the row with the count names it. Otherwise it starts a bill of its own further down.
      else if (!theirs || !asks(other) || theirs.has(other.key)) place(other, { follows: true, copies: null, copy: asks(other) })
    }
  }
  return listed
}
