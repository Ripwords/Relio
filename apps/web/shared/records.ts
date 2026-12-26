import { TAX_OFFICE } from './issuer'

export type RecordKind = 'receipt' | 'income' | 'tax' | 'other'
export type RecordRole = 'payslip' | 'ea' | 'taxPayment' | 'claimed' | 'toConfirm' | 'unusedReceipt' | 'other' | 'unsorted' | 'damaged'

interface Facts {
  kind: RecordKind | null
  damaged: boolean
  claims: readonly { status: 'suggested' | 'confirmed' }[]
  pay: { form: string } | null
  issuer: { key: string } | null
}

/** Proof of tax paid: marked as one, or sent by the tax office and neither claimed nor income. Nobody has to sort those by hand. */
const isTaxPayment = ({ kind, claims, issuer }: Pick<Facts, 'kind' | 'claims' | 'issuer'>): boolean =>
  kind === 'tax' || (kind !== 'income' && !claims.length && issuer?.key === TAX_OFFICE)

/** What a document is to the person: what it proves, or what it still needs from them. */
export function roleOf({ kind, damaged, claims, pay, issuer }: Facts): RecordRole {
  if (damaged) return 'damaged'
  if (isTaxPayment({ kind, claims, issuer })) return 'taxPayment'
  if (kind === 'income') return pay?.form === 'EA' ? 'ea' : 'payslip'
  if (claims.some(c => c.status === 'suggested')) return 'toConfirm'
  if (claims.length) return 'claimed'
  return kind === null ? 'unsorted' : kind === 'other' ? 'other' : 'unusedReceipt'
}

const NEEDS: readonly RecordRole[] = ['toConfirm', 'unusedReceipt', 'unsorted', 'damaged']
/** Whether a document waits for the person to do something. */
export const needsYou = (role: RecordRole): boolean => NEEDS.includes(role)

export type RecordTab = 'needs' | 'all' | 'receipts' | 'payslips' | 'tax' | 'other'
export interface Chip<T extends string = string> { value: T, label: string, count: number }
interface Listed extends Omit<Facts, 'pay'> { role: RecordRole, reliefs: readonly { code: string, name: string }[], duplicateOf: readonly string[] }

/** Whether a document is under "Needs you": it asks for something itself, or it may be kept twice. */
export const waitsForYou = ({ role, duplicateOf }: Pick<Listed, 'role' | 'duplicateOf'>): boolean => needsYou(role) || duplicateOf.length > 0

/** The kind of paper it is, which damage does not change. Null until someone says. */
export function tabOf({ kind, claims, issuer }: Pick<Listed, 'kind' | 'claims' | 'issuer'>): Exclude<RecordTab, 'needs' | 'all'> | null {
  if (isTaxPayment({ kind, claims, issuer })) return 'tax'
  if (kind === 'income') return 'payslips'
  if (claims.length || kind === 'receipt') return 'receipts'
  return kind === 'other' ? 'other' : null
}

const under = (item: Listed, tab: RecordTab): boolean => tab === 'all' || (tab === 'needs' ? waitsForYou(item) : tabOf(item) === tab)

export function tabCounts(items: readonly Listed[]): Record<RecordTab, number> {
  const counts = { needs: 0, all: 0, receipts: 0, payslips: 0, tax: 0, other: 0 }
  for (const item of items) for (const tab of TABS) if (under(item, tab.value)) counts[tab.value]++
  return counts
}

const TABS: readonly { value: RecordTab, label: string }[] = [
  { value: 'needs', label: 'Needs you' }, { value: 'all', label: 'All' }, { value: 'receipts', label: 'Receipts' },
  { value: 'payslips', label: 'Payslips' }, { value: 'tax', label: 'Tax payments' }, { value: 'other', label: 'Other' },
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
  const narrowed = (item: T): boolean => tab !== 'receipts' || relief === null
    || (relief === NO_RELIEF ? !item.reliefs.length : item.reliefs.some(r => r.code === relief))
  return items.filter(item => under(item, tab) && narrowed(item))
}

/** What a document is called when nobody is named on it. */
export function whatOf({ kind, pay }: Pick<Facts, 'kind' | 'pay'>): string {
  if (kind === 'income') return pay?.form === 'EA' ? 'EA form' : pay?.form === 'other' ? 'Pay statement' : 'Payslip'
  return kind === null ? 'Document to sort' : { receipt: 'Receipt', tax: 'Tax payment', other: 'Document' }[kind]
}
