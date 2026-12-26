import type { DocumentItem } from '~~/server/services/documents'
import { askOf, whatOf, type MonthSpend, type RecordAsk, type RecordRole } from '../../shared/records'
import type { RepeatOffer } from '../../shared/repeat-bills'
import type { NamedHabit, RepeatResult } from '~~/server/services/repeat-bills'
import type { JudgedClaim } from '~~/server/services/year'
import { day, monthName, plural, rm } from './format'
import { payFigures, payWhat } from './payslip'

type Named = Pick<DocumentItem, 'kind' | 'totalSen'> & { issuer: { name: string } | null, pay: { form: string } | null }

/** What to call a document: who it is from, or else what it is and how much it is for. */
export function recordTitle({ issuer, totalSen, ...facts }: Named): string {
  return issuer?.name ?? [whatOf(facts), ...(totalSen === null ? [] : [rm(totalSen)])].join(', ')
}

const icons: Record<RecordRole, string> = {
  payslip: 'i-lucide-banknote', ea: 'i-lucide-file-badge', taxPayment: 'i-lucide-landmark', claimed: 'i-lucide-receipt', toConfirm: 'i-lucide-receipt',
  unusedReceipt: 'i-lucide-receipt', other: 'i-lucide-file', unsorted: 'i-lucide-file-question-mark', damaged: 'i-lucide-file-warning',
}
/** What the person is asked to do. Settled documents say nothing. */
const asks: Record<RecordAsk, string> = { duplicate: 'Possible duplicate', unsorted: 'Sort this', toConfirm: 'Confirm claim', unusedReceipt: 'No relief yet', damaged: 'File damaged' }

export interface RecordLine {
  title: string
  /** What it is used for. The file name is here only when nobody is named on the document. */
  detail: string
  badge: string | null
  icon: string
  amountSen: number | null
  /** What the amount is, when it is not simply the total on the document. */
  amountOf?: string
}

/** A row on Records. The amount has a column of its own there, so the title leaves it out. */
export function recordLine(d: DocumentItem): RecordLine {
  // The total on a payslip is what reached the bank, so the amount shown is the pay before anything was taken off.
  const gross = d.pay?.grossSen ?? null
  const used = [...d.reliefs.map(r => r.name), ...d.sources.map(s => s.name)]
  const ask = askOf(d)
  const about = d.damaged ? [] : d.pay ? [payWhat(d.pay, d.documentDate ?? d.receivedOn), ...payFigures(d.pay), ...used] : used
  return {
    title: d.issuer?.name ?? whatOf(d),
    detail: [...about, ...(d.issuer ? [] : [d.fileName])].join(' · '),
    // Sorting or claiming a copy that is about to go is wasted, so a possible duplicate is asked about first.
    badge: d.binnedAt || !ask ? null : asks[ask],
    icon: icons[d.role],
    ...(gross === null ? { amountSen: d.totalSen } : { amountSen: gross, amountOf: 'gross pay' }),
  }
}

/** How the other copy of a possible duplicate is named: what it is, then what tells the two copies apart. */
export function copyLine(d: DocumentItem): { name: string, how: string } {
  const { title, amountSen } = recordLine(d)
  return {
    name: [title, ...(d.documentDate ? [day(d.documentDate)] : []), ...(amountSen === null ? [] : [rm(amountSen)])].join(', '),
    how: `${d.mime.startsWith('image/') ? 'Photo' : 'PDF'} added ${day(d.receivedOn)}`,
  }
}

type Claimed = Pick<DocumentItem, 'claims' | 'reliefs'>
/** The reliefs a document's confirmed claims are under, in words. Empty when it has none. */
function usedFor({ claims, reliefs }: Claimed): string {
  const codes = new Set(claims.filter(c => c.status === 'confirmed').map(c => c.code))
  return new Intl.ListFormat('en', { type: 'conjunction' }).format(reliefs.filter(r => codes.has(r.code)).map(r => r.name))
}

export type DuplicateChoice
  = | { action: 'keepThis' }
    | { action: 'binThis', otherUsedFor: string }
    | { action: 'none', usedFor: string, otherUsedFor: string }

/** What to offer for a possible duplicate. A copy with a confirmed claim is never the one offered for the bin. */
export function duplicateChoice(open: Claimed, other: Claimed): DuplicateChoice {
  const [usedHere, usedThere] = [usedFor(open), usedFor(other)]
  if (!usedThere) return { action: 'keepThis' }
  return usedHere ? { action: 'none', usedFor: usedHere, otherUsedFor: usedThere } : { action: 'binThis', otherUsedFor: usedThere }
}

/** One bar of the month strip, for someone who cannot see it. */
export const monthLabel = ({ month, sen, receipts }: MonthSpend): string =>
  `${monthName(month)}: ${receipts ? `${rm(sen)} on ${plural(receipts, 'receipt')}` : 'no receipts'}`

/** What the month strip shows, in one line: how much, on what, and when most of it was. */
export function spendLine(months: readonly MonthSpend[], year: number, relief: string | null): string {
  const total = months.reduce((n, m) => n + m.sen, 0)
  const count = months.reduce((n, m) => n + m.receipts, 0)
  const receipts = (n: number): string => `${relief ? `${relief} ` : ''}${n === 1 ? 'receipt' : 'receipts'} in ${year}`
  if (!total) return `${count} ${receipts(count)}, none with a total yet`
  const most = months.reduce((top, m) => m.sen > top.sen ? m : top)
  return `${rm(total)} on ${receipts(2)}, ${months.filter(m => m.sen > 0).length > 1 ? 'most' : 'all'} in ${monthName(most.month)}`
}

/** The documents in Records that could be the proof a claim still needs, those used for nothing first. Pay and tax documents, damaged files and what is already on the claim are left out. */
export function receiptsFor(claimId: string, documents: readonly DocumentItem[]): DocumentItem[] {
  const fits = documents.filter(d => !d.damaged && !d.binnedAt && d.kind !== 'income' && d.kind !== 'tax' && !d.claims.some(c => c.id === claimId))
  return [...fits.filter(d => !d.claims.length), ...fits.filter(d => d.claims.length)]
}

/**
 * What pressing Confirm on a suggested claim does. `check`: its document may be kept twice, so that is opened first, where the
 * notice says which copy to keep. Confirming both copies would count one bill twice. `ask`: nobody has said who it was for, which
 * changes whether it counts. `confirm`: it counts at once.
 * @param besideNotice The claim is shown in its own document, under the notice about the copy.
 */
export function confirmStep({ keptTwice, claimant, childId }: Pick<JudgedClaim, 'keptTwice' | 'claimant' | 'childId'>, besideNotice: boolean): 'check' | 'ask' | 'confirm' {
  if (keptTwice && !besideNotice) return 'check'
  return claimant === null || (claimant === 'child' && !childId) ? 'ask' : 'confirm'
}

/** The one line on Home for what else waits in Records. Null when nothing does. */
export function waitingLine({ noRelief, duplicates }: { noRelief: number, duplicates: number }): string | null {
  const parts = [
    ...(noRelief ? [`${plural(noRelief, 'receipt')} ${noRelief === 1 ? 'has' : 'have'} no relief yet`] : []),
    ...(duplicates ? [duplicates === 1 ? '1 document may be a copy of another' : `${duplicates} documents may be copies of the same bill`] : []),
  ]
  return parts.join(', and ') || null
}

/** The offer to claim an issuer's waiting bills in one press. `full`: the relief is at its limit, so the press is not the thing to push. */
export function repeatLines({ issuer, habit, documentIds, totalSen, noTotal, otherYear, noDate }: RepeatOffer<NamedHabit>, full: boolean): { title: string, notes: string[], button: string, full: boolean } {
  const count = documentIds.length
  return {
    title: `${plural(count, 'more bill')} from ${issuer.name}. Your others are under ${habit.name}.`,
    notes: [
      ...(full ? [`${habit.name} is already at its limit, so these will not lower your tax.`] : []),
      ...(otherYear ? [otherYear === 1 ? '1 other is dated in another year, so it is left out. Open it to check its date and its tax year.' : `${otherYear} others are dated in another year, so they are left out. Open each to check its date and its tax year.`] : []),
      ...(noDate ? [noDate === 1 ? '1 other has no date, so it is left out. Open it to add one.' : `${noDate} others have no date, so they are left out. Open each to add one.`] : []),
      ...(noTotal ? [noTotal === 1 ? '1 other has no total yet. Open it to add one.' : `${noTotal} others have no total yet. Open each to add one.`] : []),
    ],
    button: `Claim ${count === 1 ? 'it' : `all ${count}`} under ${habit.name} (${rm(totalSen)})`,
    full,
  }
}

/** What claiming repeat bills did: how many claims, and each receipt left out with why. */
export function repeatDone({ name, created, skipped }: Pick<RepeatResult, 'name' | 'created' | 'skipped'>, named: (documentId: string) => string): { title: string, description: string | undefined } {
  return {
    title: created.length ? `${plural(created.length, 'claim')} added under ${name}` : 'Nothing was claimed',
    description: skipped.length ? `Not claimed: ${skipped.map(s => `${named(s.documentId)}. ${s.reason}`).join(' ')}` : undefined,
  }
}
