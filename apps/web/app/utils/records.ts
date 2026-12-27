import type { DocumentItem } from '~~/server/services/documents'
import { askOf, whatOf, type CopyMark, type MonthSpend, type RecordAsk, type RecordRole } from '../../shared/records'
import { reliefFull, type RepeatOffer } from '../../shared/repeat-bills'
import { WHAT_LABEL } from '../../shared/transfers'
import type { NamedHabit, RepeatResult } from '~~/server/services/repeat-bills'
import type { JudgedClaim, YearView } from '~~/server/services/year'
import { day, monthName, plural, rm, shortDay } from './format'
import { payFigures, payWhat } from './payslip'

type Named = Pick<DocumentItem, 'kind' | 'totalSen'> & { issuer: { name: string } | null, pay: { form: string } | null }

/** What to call a document: who it is from, or else what it is and how much it is for. */
export function recordTitle({ issuer, totalSen, ...facts }: Named): string {
  return issuer?.name ?? [whatOf(facts), ...(totalSen === null ? [] : [rm(totalSen)])].join(', ')
}

const icons: Record<RecordRole, string> = {
  payslip: 'i-lucide-banknote', ea: 'i-lucide-file-badge', taxPayment: 'i-lucide-landmark', claimed: 'i-lucide-receipt', toConfirm: 'i-lucide-receipt',
  unusedReceipt: 'i-lucide-receipt', other: 'i-lucide-file', unsorted: 'i-lucide-file-question-mark', damaged: 'i-lucide-file-warning',
  transfer: 'i-lucide-arrow-down-to-line', transferToSort: 'i-lucide-arrow-down-to-line',
}
/** What the person is asked to do. Settled documents say nothing. */
const asks: Record<RecordAsk, string> = { duplicate: 'Possible duplicate', unsorted: 'Sort this', toConfirm: 'Confirm claim', unusedReceipt: 'No relief yet', damaged: 'File damaged', transferToSort: 'Say what it is' }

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
  // Money received says what the person accepted it as. A job it is proof for is already named among what uses it.
  const sorted = d.transfer?.what ? [WHAT_LABEL[d.transfer.what], ...used.filter(() => d.transfer?.what === 'job')] : null
  const about = d.damaged ? [] : d.pay ? [payWhat(d.pay, d.documentDate ?? d.receivedOn), ...payFigures(d.pay), ...used] : sorted ?? used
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
export function copyLine(d: DocumentItem, besideYear = d.year): { name: string, how: string } {
  const { title, amountSen } = recordLine(d)
  return {
    name: [title, ...(d.documentDate ? [day(d.documentDate)] : []), ...(amountSen === null ? [] : [rm(amountSen)])].join(', '),
    // A copy can be filed under another year than the document it is named on.
    how: `${d.mime.startsWith('image/') ? 'Photo' : 'PDF'} added ${day(d.receivedOn)}${d.year === besideYear ? '' : `, filed under ${d.year}`}`,
  }
}

/** A document a link asked for, as it was looked up: whose it is and where it is filed. Null when there is no such document. */
export interface Looked { id: string, found: { personId: string, item: Pick<DocumentItem, 'year' | 'binnedAt'> } | null }

export type OpenStep
  = | { do: 'nothing' }
    /** It is not in the list, so where it is has to be looked up. */
    | { do: 'find' }
    /** Show this person and year, where it is listed. */
    | { do: 'go', personId: string, year: number, clearSearch: boolean, leaveBin: boolean }
    /** It cannot be opened here. The page says why, with what to do about it. */
    | { do: 'say', what: 'binned', personId: string }
    | { do: 'say', what: 'gone' }

/**
 * What Records does about the document its address asks for, so a link to a document works whatever person, year, search or bin is in view.
 * `listed` is what the page lists now, null until it has loaded. `seen` is true once this document has been open: one that then leaves
 * the list, such as one just restored from the bin, closes and moves nothing.
 */
export function openStep(
  asked: string | null, listed: readonly Pick<DocumentItem, 'id' | 'year'>[] | null | undefined, looked: Looked | null,
  now: { personId: string, year: number, searching: boolean, binned: boolean, seen: boolean },
): OpenStep {
  if (!asked || !listed) return { do: 'nothing' }
  const here = listed.find(d => d.id === asked)
  // A search and the bin list every year. The panel shows the claims of the year in view, so that follows the document.
  if (here) return here.year === now.year || now.binned ? { do: 'nothing' } : { do: 'go', personId: now.personId, year: here.year, clearSearch: false, leaveBin: false }
  if (now.seen) return { do: 'nothing' }
  if (looked?.id !== asked) return { do: 'find' }
  if (!looked.found) return { do: 'say', what: 'gone' }
  const { personId, item } = looked.found
  if (item.binnedAt) return now.binned && personId === now.personId ? { do: 'nothing' } : { do: 'say', what: 'binned', personId }
  // Already where it is filed: the list is about to show it.
  if (personId === now.personId && item.year === now.year && !now.searching && !now.binned) return { do: 'nothing' }
  return { do: 'go', personId, year: item.year, clearSearch: now.searching, leaveBin: now.binned }
}

/** Whether looking a document up was refused because its address names none: one that is gone, or an address that was never a document's. */
export const noSuchDocument = (status: number | undefined): boolean => status === 400 || status === 404 || status === 422

/** What to say when a link to a document changes whose records are shown. Null when it stays with the same person. */
export function personNotice(to: OpenStep, nowPersonId: string | undefined, people: readonly { id: string, name: string }[]): string | null {
  if (to.do !== 'go' || to.personId === nowPersonId) return null
  const name = people.find(p => p.id === to.personId)?.name
  return name ? `Showing ${name}\u2019s records` : null
}

type Claimed = Pick<DocumentItem, 'claims' | 'reliefs'>
/** The reliefs a document's confirmed claims are under, in words. Empty when it has none. */
function usedFor({ claims, reliefs }: Claimed): string {
  const codes = new Set(claims.filter(c => c.status === 'confirmed').map(c => c.code))
  return new Intl.ListFormat('en', { type: 'conjunction' }).format(reliefs.filter(r => codes.has(r.code)).map(r => r.name))
}

export type DuplicateChoice<T>
  /** No other copy is claimed: every other copy can go. */
  = | { action: 'keepThis', bin: T[] }
    /** One other copy is claimed, so it is the one kept. `bin` is the other unclaimed copies, which go with the open one. */
    | { action: 'binThis', keep: T, bin: T[], otherUsedFor: string }
    /** Two or more are claimed. `usedFor` is empty when the open one is not among them. */
    | { action: 'none', usedFor: string, claimed: { copy: T, usedFor: string }[] }

/** What to offer for a bill that may be kept twice or more. A copy with a confirmed claim is never one offered for the bin. */
export function duplicateChoice<T extends Claimed>(open: Claimed, others: readonly T[]): DuplicateChoice<T> {
  const usedHere = usedFor(open)
  const claimed = others.flatMap(copy => usedFor(copy) ? [{ copy, usedFor: usedFor(copy) }] : [])
  const [only] = claimed
  if (!only) return { action: 'keepThis', bin: [...others] }
  if (usedHere || claimed.length > 1) return { action: 'none', usedFor: usedHere, claimed }
  return { action: 'binThis', keep: only.copy, bin: others.filter(copy => copy !== only.copy), otherUsedFor: only.usedFor }
}

type Dated = Pick<DocumentItem, 'documentDate'>
/** The date on a copy beside the date on another document: without the year when both are in the same one. */
const dayBeside = (date: string, other: string): string => date.slice(0, 4) === other.slice(0, 4) ? shortDay(date) : day(date)

/** What to say when the only other copy is dated another day than the open document. Null when the dates are the same, or one has none. */
export function dateApart(open: Dated, copy: Dated): string | null {
  const [here, there] = [open.documentDate, copy.documentDate]
  return here && there && here !== there ? `dated ${dayBeside(there, here)}; this one is dated ${dayBeside(here, there)}` : null
}

export interface CopyPick<T> {
  copy: T
  /** Whether it is ticked for the bin before the person has chosen anything. */
  ticked: boolean
  /** Why it is left unticked, in words. Null when it is ticked. */
  why: string | null
}

/**
 * Which copies of a bill are ticked for the bin before the person chooses, beside the copy that is kept. Only one that is surely the
 * same paper is: dated the same day, or with no date to compare, and not from someone else. One dated another day may be a bill of
 * its own, such as parking paid every day, so it is left unticked and says why. The person can tick it.
 */
export function copyPicks<T extends Dated & Pick<DocumentItem, 'issuer'>>(kept: Dated & Pick<DocumentItem, 'issuer'>, copies: readonly T[], what = 'bill'): CopyPick<T>[] {
  return copies.map((copy) => {
    const [here, there] = [kept.documentDate, copy.documentDate]
    const from = kept.issuer && copy.issuer && kept.issuer.key !== copy.issuer.key ? `from ${copy.issuer.name}` : null
    const dated = here && there && here !== there ? `dated ${dayBeside(there, here)}` : null
    const reason = from ?? dated
    return { copy, ticked: !reason, why: reason ? `${reason}, may be a separate ${what}` : null }
  })
}

/**
 * What a row on Records shows once the copies of one bill are listed together: the first says how many there are, the rest only that
 * they are copies. `covered`: the offer above the list already asks about this receipt, so the row does not ask again.
 */
export function listBadge({ badge, detail }: Pick<RecordLine, 'badge' | 'detail'>, mark: CopyMark | null, covered: boolean): Pick<RecordLine, 'badge' | 'detail'> {
  if (badge === asks.duplicate && mark?.copy) return { badge: null, detail: ['Another copy', ...(detail ? [detail] : [])].join(' · ') }
  if (badge === asks.duplicate && mark?.copies) return { badge: `${badge} · ${mark.copies} copies`, detail }
  return { badge: covered && badge === asks.unusedReceipt ? null : badge, detail }
}
/** Whether a row asks which copy of a bill to keep. */
export const asksWhichCopy = ({ badge }: Pick<RecordLine, 'badge'>): boolean => badge === asks.duplicate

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

/** The edited kind decides what can be added. What the document already proves stays visible. */
export function documentProof(
  item: Pick<DocumentItem, 'claims' | 'reliefs' | 'sources'> & Partial<Pick<DocumentItem, 'supports' | 'totalSen' | 'pay'>>, kind: DocumentItem['kind'] | undefined,
  view: { year: number, off: readonly string[], claims: JudgedClaim[], confirmed: { claims: YearView['confirmed']['claims'], reliefs: Parameters<typeof reliefFull>[0] }, sources: (DocumentItem['sources'][number] & { events?: YearView['sources'][number]['events'] })[] },
) {
  const used = new Set(item.claims.map(c => c.id))
  // A claim filed under another year has a name but no assessment or editor in this view.
  const lines = item.claims.map(({ id, code, status }) => {
    const claim = view.claims.find(c => c.id === id)
    const name = claim?.name ?? item.reliefs.find(r => r.code === code)?.name ?? code
    return { id, claim, name, status: claim?.status ?? status }
  })
  const waiting = lines.filter(c => c.status === 'suggested')
  const confirmed = lines.filter(c => c.status === 'confirmed').map(({ id, claim, name }) => {
    const off = !!claim && view.off.includes(claim.code)
    const status = off ? 'off' : view.confirmed.claims.find(c => c.id === id)?.status
    const counts = status ? status === 'counted' : null
    // One short reason, so "Not counted" is never a dead end: pressing the line opens the claim.
    const why = status === 'off' ? 'You switched this relief off'
      : status === 'notInThisYear' ? `No such relief in ${view.year}`
        : status === 'needsInfo' ? 'Needs an answer before it counts'
          : status === 'ineligible' ? claim?.claimantProblem ?? (claim?.unmet ? `Counts only if ${claim.unmet}` : null)
            : counts && claim && reliefFull(view.confirmed.reliefs, claim.code) ? 'This relief is at its limit' : null
    const label = `${counts === null ? 'Proof for' : counts ? 'Counts under' : 'Not counted ·'} ${name}`
    return { id, claim, label, amount: claim ? rm(claim.amountSen) : null, counts, why }
  })
  // A claim with no document yet is the likeliest one this is the proof for, so those lead the list.
  const open = kind === 'income' || kind === 'tax' || kind === 'transfer' ? [] : view.claims.filter(c => !used.has(c.id))
  const choices = [...open.filter(c => !c.documentIds.length), ...open.filter(c => c.documentIds.length)]
  const first = kind === 'receipt' && !used.size
  const another = kind === 'receipt' && used.size > 0
  const more = another || choices.length > 0
  const supports = item.supports ?? []
  const incomes = kind === 'income' ? view.sources.filter(s => !item.sources.some(mine => mine.id === s.id)) : []
  /** A payslip or EA form is one employer's: it is proof for one income at a time, so choosing another moves it. */
  const moves = !!item.pay && item.pay.form !== 'other' && item.sources.length > 0
  // The payments and costs of this year for exactly its amount, which it is not yet proof for: the ones it most likely proves.
  const wanted = kind === 'receipt' ? 'cost' : kind === 'transfer' || kind === 'tax' || moves ? null : 'paid'
  const figures = item.totalSen == null || !wanted ? [] : view.sources.flatMap(s => (s.events ?? [])
    .filter(e => e.kind === wanted && e.amountSen === item.totalSen && !e.documentId && !supports.some(mine => mine.event?.id === e.id))
    .map(event => ({ sourceId: s.id, sourceName: s.name, event })))
  /** The one thing to do next, when there is one: confirm what waits, or start the first claim. */
  const lead = waiting.length ? 'confirm' as const : first ? 'claim' as const : null
  return {
    relief: first || more || lines.length ? { first, another, more, lead, confirmed, waiting, choices } : null,
    income: kind === 'income' || supports.length || item.sources.length || figures.length ? { sources: item.sources, supports, choices: incomes, figures, moves } : null,
  }
}

/** The documents in Records that could be the proof a claim still needs, those used for nothing first. Pay and tax documents, damaged files and what is already on the claim are left out. */
export function receiptsFor(claimId: string, documents: readonly DocumentItem[]): DocumentItem[] {
  const fits = documents.filter(d => !d.damaged && !d.binnedAt && d.kind !== 'income' && d.kind !== 'tax' && !d.claims.some(c => c.id === claimId))
  return [...fits.filter(d => !d.claims.length), ...fits.filter(d => d.claims.length)]
}

/**
 * What pressing Confirm on a suggested claim does. `check`: its document may be kept twice, so nothing is confirmed until the
 * person has said which copy to keep. Confirming both copies would count one bill twice, and the server refuses it too.
 * `ask`: nobody has said who it was for, which changes whether it counts. `confirm`: it counts at once.
 */
export function confirmStep({ keptTwice, claimant, childId, claimantProblem }: Pick<JudgedClaim, 'keptTwice' | 'claimant' | 'childId' | 'claimantProblem'>): 'check' | 'ask' | 'confirm' {
  if (keptTwice) return 'check'
  return claimantProblem || claimant === null || (claimant === 'child' && !childId) ? 'ask' : 'confirm'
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
export function repeatLines(
  { issuer, habit, documentIds, totalSen, noTotal, otherYear, noDate }: RepeatOffer<NamedHabit>, full: boolean, children: readonly { id: string, name: string }[] = [],
): { title: string, notes: string[], button: string, full: boolean } {
  const count = documentIds.length
  // One press claims them for the same person. Said when that is somebody else, so it is not found out afterwards.
  const who = habit.claimant === 'spouse' ? ', for your spouse' : habit.claimant === 'parent' ? ', for your parent'
    : habit.claimant === 'child' ? `, for ${children.find(c => c.id === habit.childId)?.name ?? 'your child'}` : ''
  return {
    title: `${plural(count, 'more bill')} from ${issuer.name}. Your others are under ${habit.name}${who}.`,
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
