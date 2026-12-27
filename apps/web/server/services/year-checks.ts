import type { Assessment, ReliefResult } from '@relio/tax-engine'
import { eq } from 'drizzle-orm'
import type { Db } from '../../db/client'
import { documentDistinct, documents } from '../../db/schema'
import { bySeverity, counted, dayWords, listed as inWords, ringgit, type CheckKind, type Finding, type FindingItem, type Severity } from '../../shared/checks'
import { copyGroups, pairOf } from '../../shared/duplicates'
import { issuerKey } from '../../shared/issuer'
import { limitsInside } from '../../shared/limits-inside'
import { monthName } from '../../shared/months'
import { near, payChanges, payGap } from '../../shared/pay-levels'
import { PAY_FIGURES, disagreeWhat, type PayFigure } from '../../shared/payslip-totals'
import { READ_PROBLEMS, problemCount } from '../../shared/read-problems'
import { habitFor } from '../../shared/repeat-bills'
import { formWords, isUnsorted } from '../../shared/side-work'
import type { BackupState } from './backup-status'
import { documentsIn, type DocumentItem } from './documents'
import type { SourceInYear } from './income'
import { listMailboxes } from './mailboxes'
import type { JobPayslips } from './payslips'
import { repeatHabits } from './repeat-bills'
import { yearView, type JudgedClaim, type YearView } from './year'

export interface CheckWith {
  today: string
  /** The moment the mailboxes are held against. */
  now?: Date
  /** How the last backup went, when the caller knows. Nothing is said about backups without it. */
  backup?: BackupState
  /** Only these kinds. Everything when left out. */
  only?: readonly CheckKind[]
}

/** A mailbox is looked at every hour, so this long without a check means the checks have stopped. */
const MAIL_LATE_DAYS = 3
/** Rounding on a payslip moves a year's total by sen, never by this much. */
const FIGURE_TOLERANCE_SEN = 100
/** A new job seldom starts the day after the last one: a month with nothing recorded is worth a look. */
const GAP_DAYS = 31
/** An issuer billed in this many months of a year bills every month. */
const REPEAT_MONTHS = 4
/** More months than this missing is not a gap in a monthly bill. */
const MOST_MISSING = 2
/** Claimed from the EA form or payslips, which are their proof. */
const FROM_PAY = ['EPF_CONTRIBUTION', 'SOCSO_EIS']
const FIGURE_NAMES: Record<PayFigure, string> = { pcbSen: 'PCB', epfSen: 'EPF', socsoSen: 'SOCSO' }
const DAY = 86_400_000

const sum = (amounts: readonly (number | null)[]): number => amounts.reduce<number>((n, a) => n + (a ?? 0), 0)
const flat = (list: readonly ReliefResult[]): ReliefResult[] => list.flatMap(r => [r, ...flat(r.children)])
const daysBetween = (from: string, to: string): number => Math.round((Date.parse(to) - Date.parse(from)) / DAY)
const months = (list: readonly number[]): string => inWords(list.map(monthName))
const sameText = (a: string | null, b: string | null): boolean => (a ?? '').trim().toLowerCase() === (b ?? '').trim().toLowerCase()

const documentItem = (d: Pick<DocumentItem, 'id' | 'issuer' | 'fileName' | 'totalSen'>): FindingItem =>
  ({ type: 'document', id: d.id, label: [d.issuer?.name ?? d.fileName, ...(d.totalSen === null ? [] : [ringgit(d.totalSen)])].join(', ') })
const claimItem = (c: Pick<JudgedClaim, 'id' | 'name' | 'note' | 'amountSen'>): FindingItem =>
  ({ type: 'claim', id: c.id, label: `${[c.name, c.note].filter(Boolean).join(' · ')}, ${ringgit(c.amountSen)}` })
const incomeItem = (s: Pick<SourceInYear, 'id' | 'name'>): FindingItem => ({ type: 'income', id: s.id, label: s.name })

const inAll = (count: number, sen: number): string => `${ringgit(sen)}${count > 1 ? ' in all' : ''}`
const RECORDS = '/records?show=needs'

/** Where a relief sits among the limits: the relief it is inside when its own limit is the lower one, and whether it has such parts itself. */
export interface Place { inside: ReliefResult | null, limitsInside: boolean }

/** Whether a part has a lower limit of its own than this relief above it, by the one rule the pages use. */
const restricted = (part: ReliefResult, above: ReliefResult): boolean => limitsInside({ capSen: above.capSen, children: [part] }).length > 0

/** The place of every relief, by its code. A part with the same limit as the relief above it is placed in the nearest one with a higher limit. */
export function places(reliefs: readonly ReliefResult[]): Map<string, Place> {
  const found = new Map<string, Place>()
  const walk = (list: readonly ReliefResult[], above: readonly ReliefResult[]): void => {
    for (const relief of list) {
      found.set(relief.code, { inside: above.find(a => restricted(relief, a)) ?? null, limitsInside: limitsInside(relief).length > 0 })
      walk(relief.children, [relief, ...above])
    }
  }
  walk(reliefs, [])
  return found
}

/** A relief's name with the relief it is inside: "Dental check-up and treatment, inside Medical expenses". */
export const nameInside = (relief: ReliefResult, place: Place | undefined): string =>
  place?.inside ? `${relief.name}, inside ${place.inside.name}` : relief.name

/**
 * The reliefs with more claimed than their limit lets count, and by how much. A group is over only by what its parts did not already lose.
 * EPF and SOCSO taken from pay go over their limits for most people, and nobody claimed them, so they are left out.
 * `inside`: the relief a part is in, when the part's own lower limit is the one it went over.
 */
export function overLimits(assessment: Pick<Assessment, 'reliefs'>): { relief: ReliefResult, excessSen: number, inside: ReliefResult | null }[] {
  const over = (r: ReliefResult): number => r.capSen !== null && !r.automatic && r.status === 'eligible' ? Math.max(0, r.claimedSen - r.allowedSen) : 0
  const placed = places(assessment.reliefs)
  const walk = (reliefs: readonly ReliefResult[]): { relief: ReliefResult, excessSen: number, inside: ReliefResult | null }[] => reliefs.flatMap((relief) => {
    const excessSen = over(relief) - sum(relief.children.map(over))
    return [...walk(relief.children), ...(excessSen > 0 && !FROM_PAY.includes(relief.code) ? [{ relief, excessSen, inside: placed.get(relief.code)?.inside ?? null }] : [])]
  })
  return walk(assessment.reliefs)
}

interface Looked {
  year: number
  today: string
  view: YearView
  documents: DocumentItem[]
  /** The person has a mailbox connected, so what is missing can be looked for there. */
  hasMail: boolean
}

function duplicateDocuments({ view, documents: all }: Looked): Finding[] {
  // Two readings of one month's payslip are said under the payslips, once.
  const inDoubt = new Set(view.payslips.flatMap(j => j.months.filter(m => m.state === 'disagree').flatMap(m => m.documentIds)))
  const copies = all.filter(d => d.duplicateOf.length && d.role !== 'damaged' && !inDoubt.has(d.id))
  if (!copies.length) return []
  const here = new Set(copies.map(d => d.id))
  const bills = new Set(copyGroups(copies.map(d => ({ id: d.id, duplicateOf: d.duplicateOf.filter(id => here.has(id)) }))).values()).size || copies.length
  const [first] = copies
  return [{
    kind: 'duplicateDocuments', severity: 'fix', title: 'Documents that may be kept twice',
    detail: `${counted(bills, 'bill')} may be kept more than once, ${counted(copies.length, 'file')} in all.`,
    items: copies.map(documentItem),
    action: { label: 'Choose which to keep', to: bills === 1 && first ? `/records?document=${first.id}` : RECORDS },
  }]
}

function duplicateClaims({ view, documents: all }: Looked, distinct: ReadonlySet<string>): Finding[] {
  const copiesOf = new Map(all.map(d => [d.id, d.duplicateOf]))
  const issuers = (c: JudgedClaim): string[] => c.vendors.flatMap(v => issuerKey(v) ?? [])
  const saidApart = (a: JudgedClaim, b: JudgedClaim): boolean =>
    a.documentIds.some(x => b.documentIds.some(y => distinct.has(Object.values(pairOf(x, y)).join(' '))))
  const same = (a: JudgedClaim, b: JudgedClaim): boolean => {
    if (a.code !== b.code || a.amountSen !== b.amountSen) return false
    if ((a.claimant && b.claimant && a.claimant !== b.claimant) || (a.childId && b.childId && a.childId !== b.childId)) return false
    if (!a.documentIds.length && !b.documentIds.length) return sameText(a.note, b.note)
    if (!a.documentIds.length || !b.documentIds.length) return false
    if (a.documentIds.some(id => b.documentIds.includes(id))) return true
    if (a.documentIds.some(id => copiesOf.get(id)?.some(other => b.documentIds.includes(other)))) return true
    return !saidApart(a, b) && a.documentDate !== null && a.documentDate === b.documentDate && issuers(a).some(key => issuers(b).includes(key))
  }
  // Each claim that repeats an earlier one, with the one it repeats.
  const first: JudgedClaim[] = []
  const repeats: JudgedClaim[] = []
  view.claims.forEach((claim, at) => {
    const earlier = view.claims.slice(0, at).find(other => same(claim, other))
    if (!earlier) return
    repeats.push(claim)
    if (!first.includes(earlier) && !repeats.includes(earlier)) first.push(earlier)
  })
  if (!repeats.length) return []
  return [{
    kind: 'duplicateClaims', severity: 'fix', title: 'Claims that may be entered twice',
    detail: `${counted(repeats.length, 'claim looks', 'claims look')} the same as another one (same relief, amount and date), so ${ringgit(sum(repeats.map(c => c.amountSen)))} may be counted twice.`,
    items: [...first, ...repeats].map(claimItem),
    action: { label: 'Check them on Year', to: '/year' },
  }]
}

function payslips({ year, view, documents: all, hasMail }: Looked): Finding[] {
  const found: Finding[] = []
  const byId = new Map(all.map(d => [d.id, d]))
  for (const job of view.payslips) {
    const source = view.sources.find(s => s.id === job.sourceId)
    if (!source) continue
    const final = source.basis === 'ea'
    const quiet: Severity = final ? 'fyi' : 'look'
    const items = [incomeItem(source)]
    const openJob = { label: 'Open the job', to: `/income#income-${source.id}` }
    const disagree = disagreeWhat(job.months)
    if (disagree) {
      const more = job.months.filter(m => m.state === 'disagree').length - 1
      found.push({
        kind: 'payslipsDisagree', severity: 'fix', title: 'Payslips that disagree',
        detail: `${source.name}: ${disagree.replace(/\.$/, '')}${more > 0 ? `, and so does ${counted(more, 'more month')}` : ''}.`,
        items: job.months.filter(m => m.state === 'disagree').flatMap(m => m.documentIds).flatMap(id => byId.get(id) ?? []).map(documentItem),
        action: { label: 'Open the payslips', to: '/records?show=payslips' },
      })
    }
    const missing = job.months.flatMap((m, i) => m.state === 'missing' ? [i + 1] : [])
    if (missing.length && job.found > 0) {
      found.push({
        kind: 'missingPayslips', severity: quiet, title: 'Payslips missing',
        detail: `${source.name}: no payslip for ${months(missing)} (${job.found} of ${job.expected} kept).`,
        // The payslips kept say who sends them and how they are named, so the mailbox can be asked for these months.
        items, action: hasMail ? { label: 'Look in my email', to: `/emails?job=${source.id}&months=${missing.map(m => `${year}-${String(m).padStart(2, '0')}`).join(',')}` } : { label: 'Add payslips', to: '/add' },
      })
    }
    // With the EA form in, payslips add nothing.
    else if (missing.length && !job.found && !disagree && !final) {
      found.push({
        kind: 'noPayslips', severity: 'fyi', title: 'Job with no payslips',
        detail: `${source.name}: no payslip is kept for any of its ${counted(job.expected, 'month')}.`,
        items, action: { label: 'Add payslips', to: '/add' },
      })
    }
    const lacking = PAY_FIGURES.flatMap((key) => {
      const without = job.lacking[key]
      return without.length && without.length < job.found ? [`${FIGURE_NAMES[key]} is not on the ${without.length === 1 ? 'payslip' : 'payslips'} for ${months(without)}`] : []
    })
    if (lacking.length) {
      found.push({
        kind: 'payslipFiguresMissing', severity: quiet, title: 'Payslip figures missing',
        detail: `${source.name}: ${lacking.join('; ')}, but is on the others.`,
        items, action: { label: 'Open the payslips', to: '/records?show=payslips' },
      })
    }
    const differs = totalsDiffer(year, job, source)
    if (differs) found.push({ kind: 'payslipTotalsDiffer', severity: 'look', title: 'Payslips differ from recorded pay', detail: `${source.name}: ${differs}`, items, action: openJob })
  }
  return found
}

/** How a job's payslips disagree with the EA form or the pay recorded, in words. Null when they agree, or cannot be compared yet. */
function totalsDiffer(year: number, job: JobPayslips, source: SourceInYear): string | null {
  if (source.basis !== 'ea') {
    const gap = payGap(year, job.months, source)
    if (gap) return `payslips add up to ${ringgit(gap.payslipsSen)} for the same months your records give ${ringgit(gap.recordedSen)}.`
    const lines = payChanges(year, job.months, source, job.over)?.lines.filter(l => l.differs) ?? []
    return lines.length ? `payslips show ${counted(lines.length, 'pay level or bonus', 'pay levels or bonuses')} that your records do not.` : null
  }
  // Only a whole year of payslips can be held against a year's figure.
  if (!job.complete) return null
  const pairs: { name: string, slips: number, entered: number }[] = []
  const gross = job.months.some(m => m.state === 'found' && m.grossSen === null) ? null : sum(job.months.map(m => m.grossSen))
  if (gross !== null && source.figures.totalSen !== null && !near(gross, source.figures.totalSen)) pairs.push({ name: 'pay', slips: gross, entered: source.figures.totalSen })
  for (const key of PAY_FIGURES) {
    const [slips, entered] = [job[key], source.figures[key]]
    if (slips !== null && entered !== null && Math.abs(slips - entered) > FIGURE_TOLERANCE_SEN) pairs.push({ name: FIGURE_NAMES[key], slips, entered })
  }
  if (!pairs.length) return null
  return `payslips show ${inWords(pairs.map(p => `${p.name} ${ringgit(p.slips)}`))}; the EA form shows ${inWords(pairs.map(p => ringgit(p.entered)))}.`
}

function claims({ view, documents: all }: Looked, habits: Awaited<ReturnType<typeof repeatHabits>>): Finding[] {
  const found: Finding[] = []
  const confirmed = view.claims.filter(c => c.status === 'confirmed')
  const waiting = view.claims.filter(c => c.status === 'suggested')
  const off = new Set(view.off)

  if (waiting.length) {
    found.push({
      kind: 'suggestionsWaiting', severity: 'fix', title: 'Suggested claims not confirmed',
      detail: `${counted(waiting.length, 'suggested claim')}, ${inAll(waiting.length, sum(waiting.map(c => c.amountSen)))}, ${waiting.length === 1 ? 'does' : 'do'} not count until you confirm ${waiting.length === 1 ? 'it' : 'them'}.`,
      items: waiting.map(claimItem), action: { label: 'Confirm on Home', to: '/' },
    })
  }
  const held = new Set(view.suggestions.filter(s => s.hold === 'who' || s.hold === 'nobody').map(s => s.id))
  const nobody = view.claims.filter(c => c.status === 'suggested' ? held.has(c.id) : !!c.claimantProblem)
  if (nobody.length) {
    found.push({
      kind: 'whoUnanswered', severity: 'fix', title: 'Claims that need who they were for',
      detail: `${counted(nobody.length, 'claim')}, ${inAll(nobody.length, sum(nobody.map(c => c.amountSen)))}, cannot count until you say who ${nobody.length === 1 ? 'it was' : 'they were'} for.`,
      items: nobody.map(claimItem), action: nobody.some(c => c.status === 'suggested') ? { label: 'Answer on Home', to: '/' } : { label: 'Answer on Year', to: '/year' },
    })
  }
  const refused = confirmed.filter(c => !c.claimantProblem && (c.unmet !== null || off.has(c.code)))
  const [worst] = refused
  if (worst) {
    const why = off.has(worst.code) ? `${worst.name} is switched off in this year’s rules` : `${worst.name} counts only if ${worst.unmet}`
    found.push({
      kind: 'claimsNotCounted', severity: 'fix', title: 'Confirmed claims that count for nothing',
      detail: `${counted(refused.length, 'confirmed claim')}, ${inAll(refused.length, sum(refused.map(c => c.amountSen)))}, ${refused.length === 1 ? 'does' : 'do'} not count: ${why}.`,
      items: refused.map(claimItem), action: { label: 'Check them on Year', to: '/year' },
    })
  }
  // A confirmed claim from an insurance statement that the rules say cannot count as it stands. It is the person's, so it is only said.
  for (const statement of view.statements) {
    const wrong = statement.lines.filter(l => l.state === 'wrong')
    const own = wrong.flatMap(l => confirmed.find(c => c.id === l.claimId) ?? [])
    const [first] = wrong
    if (!first || !own.length) continue
    found.push({
      kind: 'premiumsNotCounted', severity: 'fix', title: 'Insurance claims that cannot count',
      detail: `${counted(own.length, 'confirmed claim')}, ${inAll(own.length, sum(own.map(c => c.amountSen)))}, cannot count as ${own.length === 1 ? 'it stands' : 'they stand'}. ${first.label}: ${first.reason}`,
      items: own.map(claimItem), action: { label: own.length === 1 ? 'Remove this claim' : 'Remove these claims', to: `/records?document=${statement.documentId}` },
    })
  }
  const [unchecked] = view.uncheckedStatements
  if (unchecked) {
    const count = view.uncheckedStatements.length
    found.push({
      kind: 'statementsNotChecked', severity: 'look', title: 'Insurance statements to read again',
      detail: `${counted(count, 'insurance statement was', 'insurance statements were')} read before Relio checked each line against the rules. Open ${count === 1 ? 'it' : 'each'} and press Read the details for me.`,
      items: [], action: { label: 'Open in Records', to: `/records?document=${unchecked}` },
    })
  }
  // What is confirmed is what is over. A suggestion that would go over says so on its own card.
  for (const { relief, excessSen, inside } of overLimits(view.confirmed)) {
    // A relief can go over on its parts alone, so the claims under it are the ones to show.
    const under = new Set(flat([relief]).map(r => r.code))
    const own = confirmed.filter(c => under.has(c.code))
    if (!own.length) continue
    // What the parts already lost is said under each of them.
    const more = excessSen < relief.claimedSen - relief.allowedSen ? ' more' : ''
    found.push({
      kind: 'overLimit', severity: 'fyi', title: 'Claims over a relief’s limit',
      detail: `${relief.name}: ${ringgit(relief.claimedSen)} claimed against a limit of ${ringgit(relief.allowedSen)}${inside ? ` inside ${inside.name}` : ''}, so ${ringgit(excessSen)}${more} does not count.`,
      items: own.map(claimItem), action: { label: 'See it on Year', to: '/year' },
    })
  }

  // Bills of an issuer whose other bills are all claimed one way, where that relief still has room.
  const room = new Map(flat(view.possible.reliefs).map(r => [r.code, r]))
  const placed = places(view.possible.reliefs)
  const offered = new Set<string>()
  for (const habit of habits) {
    const relief = room.get(habit.code)
    const bills = all.filter(d => habitFor(d, [habit]) && d.totalSen)
    const [first] = bills
    if (!first || !relief || relief.status === 'notEligible' || relief.leftSen <= 0) continue
    for (const bill of bills) offered.add(bill.id)
    // The room of a part is not the room of the relief it is inside, and a relief's room is not all open to one part.
    const place = placed.get(relief.code)
    const where = place?.inside ? ` inside ${place.inside.name}` : place?.limitsInside ? ' overall, with limits inside' : ''
    found.push({
      kind: 'roomLeft', severity: 'look', title: 'Unclaimed bills with room left',
      detail: `${bills.length} ${first.issuer?.name ?? ''} ${bills.length === 1 ? 'bill' : 'bills'}, ${inAll(bills.length, sum(bills.map(d => d.totalSen)))}, ${bills.length === 1 ? 'is' : 'are'} not claimed and ${relief.name} has ${ringgit(relief.leftSen)} left${where}.`,
      items: bills.map(documentItem), action: { label: 'Claim them in Records', to: RECORDS },
    })
  }
  const unused = all.filter(d => d.role === 'unusedReceipt' && !d.duplicateOf.length && !offered.has(d.id))
  if (unused.length) {
    found.push({
      kind: 'unclaimedReceipts', severity: 'look', title: 'Receipts with no claim',
      detail: `${counted(unused.length, 'receipt')}, ${inAll(unused.length, sum(unused.map(d => d.totalSen)))}, ${unused.length === 1 ? 'is' : 'are'} kept with no claim.`,
      items: unused.map(documentItem), action: { label: 'Open in Records', to: RECORDS },
    })
  }
  const bare = confirmed.filter(c => !c.documentIds.length && !FROM_PAY.includes(c.code))
  const [only] = bare
  if (only) {
    found.push({
      kind: 'claimsWithoutDocument', severity: 'fyi', title: 'Claims with no document',
      detail: `${counted(bare.length, 'confirmed claim')}, ${inAll(bare.length, sum(bare.map(c => c.amountSen)))}, ${bare.length === 1 ? 'has' : 'have'} no receipt attached.`,
      items: bare.map(claimItem), action: bare.length === 1 ? { label: 'Add its receipt', to: `/add?claim=${only.id}` } : { label: 'See them on Year', to: '/year' },
    })
  }
  if (view.couldBeFor) {
    const open = view.claims.filter(c => view.couldBeFor?.claimIds.includes(c.id))
    found.push({
      kind: 'couldBeFor', severity: 'look', title: 'Claims from before your family changed',
      detail: `${counted(open.length, 'confirmed claim was', 'confirmed claims were')} answered “Me” before you had a spouse or child. Check who ${open.length === 1 ? 'it was' : 'each was'} for.`,
      items: open.map(claimItem), action: { label: 'Check them on Year', to: '/year' },
    })
  }
  for (const better of view.household?.betterClaimedBy ?? []) {
    const mine = better.personId === view.person.id
    found.push({
      kind: 'betterClaimedBySpouse', severity: 'look', title: mine ? 'A relief you should claim' : 'A relief your spouse should claim',
      detail: `${better.name} would save ${ringgit(better.savingSen)} more tax if ${mine ? `you claimed it instead of ${view.household?.spouseName}` : `${view.household?.spouseName} claimed it`}.`,
      items: view.claims.filter(c => c.code === better.code).map(claimItem), action: { label: 'See it on Year', to: '/year' },
    })
  }
  return found
}

function repeatBills({ year, documents: all }: Looked): Finding[] {
  const bills = all.filter(d => (d.role === 'claimed' || d.role === 'toConfirm' || d.role === 'unusedReceipt') && d.issuer && d.documentDate?.startsWith(`${year}-`))
  const found: Finding[] = []
  for (const key of new Set(bills.map(d => d.issuer?.key))) {
    const own = bills.filter(d => d.issuer?.key === key)
    const billed = [...new Set(own.map(d => Number(d.documentDate?.slice(5, 7))))].sort((a, b) => a - b)
    const [first, last] = [billed[0], billed.at(-1)]
    // About one bill a month, and at least one of them claimed: a shop visited often is not a bill.
    if (first === undefined || last === undefined || billed.length < REPEAT_MONTHS || own.length > billed.length + 2 || !own.some(d => d.claims.length)) continue
    const missing = Array.from({ length: last - first + 1 }, (_, i) => first + i).filter(m => !billed.includes(m))
    if (!missing.length || missing.length > MOST_MISSING) continue
    found.push({
      kind: 'repeatBillGap', severity: 'look', title: 'Repeat bill with a month missing',
      detail: `${own[0]?.issuer?.name}: bills for ${billed.length} months, none for ${months(missing)}.`,
      items: own.map(documentItem), action: { label: 'Add the bill', to: '/add' },
    })
  }
  return found
}

function income({ year, today, view, documents: all }: Looked): Finding[] {
  const found: Finding[] = []
  const { sources } = view
  const yearEnd = `${year}-12-31`
  const until = today < yearEnd ? today : yearEnd
  const { transfers } = view
  if (transfers.count) {
    const from = transfers.payers === 1 && transfers.largest?.payer ? ` from ${transfers.largest.payer}` : transfers.payers > 1 ? ` from ${transfers.payers} payers` : ''
    found.push({
      kind: 'transfersUnsorted', severity: 'fix', title: 'Money received not sorted',
      detail: `${counted(transfers.count, 'transfer')}${from}, ${inAll(transfers.count, transfers.sen)}: say whether ${transfers.count === 1 ? 'it is' : 'they are'} income. Nothing is counted until you do.`,
      items: all.filter(d => d.role === 'transferToSort').map(documentItem), action: { label: 'Say what they are', to: '/income#received' },
    })
  }
  for (const source of sources.filter(s => s.basis === 'unknown')) {
    found.push({
      kind: 'incomeAmountMissing', severity: 'fix', title: 'Income with no amount',
      detail: `${source.name} has no amount for ${year}, so it adds nothing to your income.`,
      items: [incomeItem(source)], action: { label: 'Enter it', to: `/income?change=${source.kind === 'job' ? 'pay' : 'payment'}&source=${source.id}` },
    })
  }
  for (const source of sources.filter(isUnsorted)) {
    found.push({
      kind: 'sideWorkUnsorted', severity: 'fix', title: 'Side work: how it is paid not answered',
      detail: `${source.name}: say how you are paid for it. That decides whether it is a job, a business on Form B, or other income on Form BE.`,
      items: [incomeItem(source)], action: { label: 'Answer', to: `/income?change=edit&source=${source.id}` },
    })
  }
  for (const offer of view.jobOffers) {
    const [from, to] = [offer.first, offer.last].map(period => `${monthName(Number(period.slice(5, 7)))} ${period.slice(0, 4)}`)
    found.push({
      kind: 'payslipsNoJob', severity: 'fix', title: 'Payslips that belong to no job',
      detail: `${offer.name}: ${counted(offer.documentIds.length, 'payslip')}${from === to ? ` for ${from}` : `, ${from} to ${to}`}, and no job recorded for them. None of their pay is counted until you add the job.`,
      items: offer.documentIds.map(id => ({ type: 'document' as const, id, label: `Payslip from ${offer.name}` })), action: { label: 'Add it as a job', to: '/income' },
    })
  }
  const [ea] = view.missingEa
  if (ea) {
    found.push({
      kind: 'eaMissing', severity: 'look', title: 'EA form not entered',
      detail: `${inWords(view.missingEa.map(s => s.name))}: the ${year} figures are an estimate until the EA form is entered.`,
      items: view.missingEa.map(incomeItem), action: { label: 'Enter the figures', to: view.missingEa.length === 1 ? `/income?change=edit&source=${ea.id}` : '/income' },
    })
  }
  const jobs = sources.filter(s => s.kind === 'job')
  for (const job of jobs) {
    const { endDate } = job
    if (!endDate || !endDate.startsWith(`${year}-`) || daysBetween(endDate, until) <= GAP_DAYS) continue
    if (sources.some(s => s !== job && s.startDate <= until && (s.endDate === null || s.endDate > endDate))) continue
    found.push({
      kind: 'jobEndedNoIncome', severity: 'look', title: 'No income after a job ended',
      detail: `${job.name} ended on ${dayWords(endDate)} and nothing is recorded after it.`,
      items: [incomeItem(job)], action: { label: 'Add income', to: '/income?change=add' },
    })
  }
  for (const source of sources.filter(s => s.kind !== 'job' && s.basis === 'entered' && !s.events.length && s.sen > 0)) {
    if (all.some(d => d.sources.some(s => s.id === source.id))) continue
    found.push({
      kind: 'sideIncomeNoRecords', severity: 'look', title: 'Side income with nothing to show',
      detail: `${source.name}: ${ringgit(source.sen)} is entered as one total, with no payments or documents.`,
      items: [incomeItem(source)], action: { label: 'Open it', to: `/income#income-${source.id}` },
    })
  }
  jobs.forEach((a, at) => {
    for (const b of jobs.slice(at + 1)) {
      const from = [a.startDate, b.startDate, `${year}-01-01`].sort().at(-1) ?? ''
      const to = [a.endDate ?? yearEnd, b.endDate ?? yearEnd, yearEnd].sort()[0] ?? ''
      if (daysBetween(from, to) <= GAP_DAYS) continue
      found.push({
        kind: 'overlappingJobs', severity: 'fyi', title: 'Two jobs at the same time',
        detail: `${a.name} and ${b.name} overlap from ${dayWords(from)} to ${dayWords(to)}.`,
        items: [incomeItem(a), incomeItem(b)], action: { label: 'See your income', to: '/income' },
      })
    }
  })
  return found
}

function housekeeping({ year, view, documents: all }: Looked): Finding[] {
  const found: Finding[] = []
  const file = { label: 'See the figures', to: '/year#file' }
  const asked = view.sources.length ? view.questions.length + (view.person.maritalStatus === null ? 1 : 0) : 0
  if (asked) {
    found.push({
      kind: 'questionsUnanswered', severity: 'fix', title: 'Questions not answered',
      detail: `${counted(asked, 'question')} about ${year} ${asked === 1 ? 'is' : 'are'} not answered, which can hold back a relief.`,
      items: [], action: { label: 'Answer them', to: '/year#details' },
    })
  }
  if (view.carriedFrom !== null && view.sources.length) {
    found.push({
      kind: 'detailsCarried', severity: 'look', title: 'Details copied from an earlier year',
      detail: `Your details for ${year} were copied from ${view.carriedFrom} and not checked.`,
      items: [], action: { label: 'Check them', to: '/year#details' },
    })
  }
  if (view.filing === 'late') {
    found.push({
      kind: 'notFiled', severity: 'fix', title: 'Return not marked as filed',
      detail: `${formWords(view)} for ${year} was due by ${dayWords(view.dueOnline ?? view.due)} and is not marked as filed.`, items: [], action: file,
    })
  }
  if (view.unfiledYear) {
    found.push({
      kind: 'notFiled', severity: 'fix', title: 'Return not marked as filed',
      detail: `${view.unfiledYear} has confirmed claims and is not marked as filed.`, items: [], action: { ...file, year: view.unfiledYear },
    })
  }
  if (view.filed?.changed) {
    found.push({
      kind: 'filedChanged', severity: 'look', title: 'Records changed after filing',
      detail: `Your ${year} records no longer match what you filed on ${dayWords(view.filed.filedOn)}.`, items: [], action: { label: 'Compare', to: '/year#file' },
    })
  }
  const damaged = all.filter(d => d.role === 'damaged')
  if (damaged.length) {
    found.push({
      kind: 'damagedFiles', severity: 'fix', title: 'Files that no longer open',
      detail: `${counted(damaged.length, 'file is', 'files are')} damaged and cannot be opened. Add ${damaged.length === 1 ? 'it' : 'them'} again.`,
      items: damaged.map(documentItem), action: { label: 'Open in Records', to: RECORDS },
    })
  }
  const unsorted = view.unsorted.filter(d => !d.damaged).length
  const unread = view.unreadPayslips
  if (unsorted || unread) {
    const parts = [
      ...(unsorted ? [`${counted(unsorted, 'document is', 'documents are')} not sorted`] : []),
      ...(unread ? [`${counted(unread, 'pay document has', 'pay documents have')} no figures read${unreadWhy(view.unreadWhy)}`] : []),
    ]
    found.push({
      kind: 'documentsNotRead', severity: 'look', title: 'Documents not read or sorted', detail: `${parts.join(' and ')}.`,
      items: all.filter(d => d.role === 'unsorted').map(documentItem), action: { label: 'Open in Records', to: unsorted ? RECORDS : '/records?show=payslips' },
    })
  }
  return found
}

/** Why the pay documents have no figures, when a reading was tried: "(1 is locked and needs its password, 1 has not been read yet)". */
function unreadWhy(why: YearView['unreadWhy']): string {
  // One that is not a payslip is not among those counted as waiting.
  const parts = READ_PROBLEMS.flatMap(problem => problem !== 'notPayslip' && why[problem] ? [problemCount(problem, why[problem])] : [])
  return parts.length ? ` (${[...parts, ...(why.untried ? [problemCount('untried', why.untried)] : [])].join(', ')})` : ''
}

function mail(boxes: Awaited<ReturnType<typeof listMailboxes>>, now: Date): Finding[] {
  const action = { label: 'See email', to: '/settings#email' }
  return boxes.flatMap((box): Finding[] => {
    if (box.problem === 'signIn') return [{ kind: 'mailboxProblem', severity: 'fix', title: 'Email cannot be read', detail: `Relio can no longer sign in to ${box.address}.`, items: [], action }]
    if (!box.checkedAt || now.getTime() - Date.parse(box.checkedAt) <= MAIL_LATE_DAYS * DAY) return []
    return [{ kind: 'mailboxProblem', severity: 'look', title: 'Email not checked lately', detail: `${box.address} was last checked on ${dayWords(box.checkedAt)}.`, items: [], action }]
  })
}

function backups(backup: BackupState | undefined): Finding[] {
  if (!backup || backup.state === 'none' || backup.state === 'ok') return []
  const on = dayWords(backup.finishedAt)
  const action = { label: 'See backups', to: '/settings#backup' }
  return backup.state === 'failed'
    ? [{ kind: 'backupLate', severity: 'fix', title: 'The last backup failed', detail: `The backup on ${on} failed, so there is no fresh copy.`, items: [], action }]
    : [{ kind: 'backupLate', severity: 'look', title: 'Backups have stopped', detail: `The last backup finished on ${on}.`, items: [], action }]
}

/**
 * Everything in one year of one person's records that is worth fixing or looking at, worked out from the records alone:
 * what to fix first, then what to look at, then what is only good to know. Nothing is changed, and nothing a model said is used.
 * Each finding names where in the app it is solved.
 */
export async function checkYear(db: Db, personId: string, year: number, { today, now = new Date(), backup, only }: CheckWith): Promise<Finding[]> {
  const view = await yearView(db, personId, year, today)
  const boxes = (await listMailboxes(db, now)).filter(box => box.personId === personId)
  const looked: Looked = { year, today, view, documents: await documentsIn(db, personId, year), hasMail: boxes.length > 0 }
  const distinct = new Set((await db.select({ a: documentDistinct.a, b: documentDistinct.b }).from(documentDistinct)
    .innerJoin(documents, eq(documents.id, documentDistinct.a)).where(eq(documents.personId, personId))).map(({ a, b }) => `${a} ${b}`))
  const found = [
    ...duplicateDocuments(looked), ...duplicateClaims(looked, distinct), ...payslips(looked),
    ...claims(looked, await repeatHabits(db, personId, year)), ...repeatBills(looked), ...income(looked), ...housekeeping(looked),
    ...mail(boxes, now), ...backups(backup),
  ]
  return bySeverity(only ? found.filter(f => only.includes(f.kind)) : found)
}
