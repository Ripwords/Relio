import type { ReliefResult } from '@relio/tax-engine'
import type { YearView } from '~~/server/services/year'
import type { Owed } from '~~/server/services/settling'
import { payIn } from '../../shared/pay'
import { bySeverity, type CheckKind, type CheckRow, type ShownFinding } from '../../shared/checks'
import type { Idea } from '../../shared/savings'
import { formWords } from '../../shared/side-work'
import { limitsInside, overLimitSen } from '../../shared/limits-inside'
import { claimTarget, estimateRange } from '../../shared/year-summary'
import { day, monthName, plural, rm, rmAbout, shortDay } from './format'

const DAY_MS = 86_400_000
/** Whole days from one date to another. Below zero when the second is earlier. */
export const daysUntil = (today: string, date: string): number => Math.round((Date.parse(date) - Date.parse(today)) / DAY_MS)

/** Employers must hand out the EA form by the last day of February after the year. The rules data has no date for it, so it follows the year. */
export const eaFormDay = (year: number): string => new Date(Date.UTC(year + 1, 2, 0)).toISOString().slice(0, 10)
/** LHDN takes returns for a year from 1 March after it. The rules data has no date for it, so it follows the year. */
export const filingOpensDay = (year: number): string => `${year + 1}-03-01`
export const lastSpendingDay = (year: number): string => `${year}-12-31`

/**
 * `spend`: the last day a payment counts for the year's reliefs. `ea`: the EA form is due from the employer.
 * `opens`: returns can be sent in. `due`: the return is due. `late`: its last day has passed and it is not marked as filed.
 */
export interface CycleStep {
  key: 'spend' | 'ea' | 'opens' | 'due' | 'late'
  date: string
  /** Days from today. Below zero only for `late`. */
  days: number
  /** The job whose EA form is waited for, when there is one to enter it under. */
  sourceId?: string
}

type CycleView = Pick<YearView, 'year' | 'filed' | 'sources' | 'due' | 'dueOnline' | 'missingEa'>

/**
 * The dated steps still ahead for a year, nearest first. A filed year has none.
 * The filing dates are the rules' own, for the form this person files. Once the paper date passes, the later date for filing online stands in.
 */
export function cycleSteps(view: CycleView, today: string): CycleStep[] {
  if (view.filed) return []
  const { year } = view
  const last = view.dueOnline ?? view.due
  const step = (key: CycleStep['key'], date: string, sourceId?: string): CycleStep => ({ key, date, days: daysUntil(today, date), ...(sourceId ? { sourceId } : {}) })
  // With nothing recorded, nobody can say a return was due at all.
  if (today > last) return view.sources.length ? [step('late', last)] : []
  // Before the year ends no form can have come. After it, a form that lacks its EPF and SOCSO is still waited for.
  const awaited = today > lastSpendingDay(year) ? view.missingEa : view.sources.filter(s => s.kind === 'job' && s.basis !== 'ea')
  // No income recorded says nothing about whether there is an employer, so the form is still named.
  const ea = !view.sources.length || awaited.length > 0
  return [
    step('spend', lastSpendingDay(year)),
    ...(ea ? [step('ea', eaFormDay(year), awaited[0]?.id)] : []),
    step('opens', filingOpensDay(year)),
    step('due', today > view.due ? last : view.due),
  ].filter(s => s.date >= today)
}

/** When a step is, as its first words: the days left when it is near, the date when it is not. */
export function stepWhen({ key, days, date }: CycleStep): string {
  if (key === 'late') return 'Overdue'
  if (days === 0) return 'Today'
  if (days === 1) return 'Tomorrow'
  if (days <= 30) return `${days} days`
  return key === 'ea' ? `By ${shortDay(date)}` : shortDay(date)
}

/** What a step is, and a second line where the date alone would mislead. */
export function stepText(step: CycleStep, view: Pick<YearView, 'year' | 'form' | 'due' | 'dueOnline'> & Partial<Pick<YearView, 'formOpen' | 'dueForB'>>): { label: string, note: string | null } {
  const form = formWords({ form: view.form, formOpen: view.formOpen })
  /** While an entry leaves the form open, the date shown is the earlier one. */
  const open = (note: string | null): string | null => view.formOpen ? [`This is the date for Form BE. Form B is due ${view.dueForB ? `on ${shortDay(view.dueForB)}` : 'later'}.`, note].filter(Boolean).join(' ') : note
  switch (step.key) {
    case 'spend': return { label: `Last day to spend for ${view.year} reliefs`, note: null }
    case 'ea': return { label: 'EA form from your employer', note: null }
    case 'opens': return { label: 'e-Filing opens', note: null }
    case 'late': return { label: `${form} was due by ${day(step.date)}`, note: 'If you have filed it, mark it as filed. If not, file it soon, because LHDN can charge a penalty.' }
    case 'due': {
      if (step.date !== view.due) return { label: `${form} due through e-Filing`, note: open(`The paper form was due on ${shortDay(view.due)}.`) }
      return { label: `${form} due`, note: open(view.dueOnline && view.dueOnline !== view.due ? `e-Filing is accepted until ${shortDay(view.dueOnline)}.` : null) }
    }
  }
}

interface Range { lowSen: number, highSen: number }

/**
 * Where someone stands for a year. `filed`: what was filed, and the money still to move for it.
 * `noIncome`: nothing to work a tax out from. `estimate`: the tax, and what is left of it once the tax already paid is known.
 */
export type Stand =
  | { kind: 'filed', taxSen: number, filedOn: string, owed: Owed | null }
  | { kind: 'noIncome' }
  | {
    kind: 'estimate'
    tax: Range
    /** Income without an amount yet: the tax can only go up, so nothing is said about what is left. */
    partial: boolean
    /** Monthly tax deductions and instalments together. Null until every job has its figure. */
    paidSen: number | null
    /** `either`: the two ends of the estimate fall on different sides, so no single figure is honest. */
    outcome: 'refund' | 'toPay' | 'even' | 'either' | null
    balance: Range | null
  }

type StandView = Pick<YearView, 'year' | 'filed' | 'sources' | 'confirmed' | 'possible' | 'balance' | 'owed'>

export function standOf(view: StandView): Stand {
  if (view.filed) return { kind: 'filed', taxSen: view.filed.taxSen, filedOn: view.filed.filedOn, owed: view.owed.find(o => o.year === view.year) ?? null }
  if (!view.sources.length) return { kind: 'noIncome' }
  const partial = view.sources.some(s => s.basis === 'unknown')
  const balance = partial ? null : view.balance
  const outcome = !balance ? null : balance.highSen < 0 ? 'refund' : balance.lowSen > 0 ? 'toPay' : balance.lowSen === 0 && balance.highSen === 0 ? 'even' : balance.lowSen < 0 ? 'either' : 'toPay'
  return { kind: 'estimate', tax: estimateRange(view), partial, paidSen: balance ? view.confirmed.taxSen - balance.highSen : null, outcome, balance }
}

/** Two ends of an estimate as one amount when they round to the same ringgit. */
export const aboutRange = (a: number, b: number): string => rmAbout(a) === rmAbout(b) ? rmAbout(b) : `${rmAbout(a)} to ${rmAbout(b)}`

/** The one figure that matters most, with what it is. */
export function standFigure(stand: Extract<Stand, { kind: 'estimate' }>, year: number): { label: string, amount: string } {
  const { balance, outcome, tax } = stand
  if (balance && outcome === 'refund') return { label: `Likely refund for ${year}`, amount: aboutRange(-balance.highSen, -balance.lowSen) }
  if (balance && outcome === 'toPay') return { label: `Likely left to pay for ${year}`, amount: aboutRange(balance.lowSen, balance.highSen) }
  if (outcome === 'even') return { label: `Left to pay for ${year}`, amount: rmAbout(0) }
  return { label: `Estimated tax for ${year}`, amount: aboutRange(tax.lowSen, tax.highSen) }
}

export interface ReliefBar {
  /** The relief a new claim goes under. Null when no claim can be added under it. */
  code: string | null
  name: string
  usedSen: number
  /** Null when the relief has no limit. */
  capSen: number | null
  leftSen: number
  /** The tax that using what is left would save. Nothing while there is no tax to save. */
  worthSen: number
  /** How full the bar is, out of 100. */
  share: number
  /** Claimed and allowed, and still left out because the limit is reached. */
  overSen: number
  /** The parts inside it with a lower limit of their own. Room in the relief is open to each only up to that. */
  parts: ReliefBar[]
}

/** How many reliefs the chart shows before the rest is folded away. */
export const RELIEFS_SHOWN = 6
/** With nothing claimed yet, the few reliefs worth the most stand in. */
const RELIEFS_UNUSED_SHOWN = 3

type ReliefView = Pick<YearView, 'confirmed' | 'possible' | 'claimable' | 'filed'> & { claims: readonly Pick<YearView['claims'][number], 'code'>[] }

/**
 * The reliefs this person can use, each with what is used of its limit. The ones they use come first, because those are the ones
 * that matter to them. `open`: the year can still be spent in, so within each part the room worth the most tax comes first.
 * Otherwise what was used the most does. `lead` is how many show before the rest is folded away.
 */
export function reliefBars(view: ReliefView, open: boolean): { bars: ReliefBar[], lead: number, totalSen: number, automaticSen: number } {
  // The lower figure's reliefs, as the Year page lists them. A filed year shows the records as they stand.
  const end = view.filed || view.possible.taxSen > view.confirmed.taxSen ? view.confirmed : view.possible
  const used = (b: ReliefBar): number => b.usedSen > 0 ? 1 : 0
  const bar = (r: ReliefResult): ReliefBar => ({
    code: claimTarget(r, view.claimable), name: r.name, usedSen: r.allowedSen, capSen: r.capSen, leftSen: r.leftSen, worthSen: r.couldSaveSen,
    share: r.capSen ? Math.min(100, r.allowedSen / r.capSen * 100) : r.allowedSen > 0 ? 100 : 0,
    // Only what the person claimed can be over: what comes from pay is not theirs to change.
    overSen: view.claims.some(c => c.code === r.code) ? overLimitSen(r) : 0, parts: limitsInside(r).map(bar).sort((a, b) => b.usedSen - a.usedSen),
  })
  const bars = end.reliefs
    .filter((r: ReliefResult) => !r.automatic && r.status !== 'notEligible' && (r.allowedSen > 0 || r.leftSen > 0))
    .map(bar)
    .sort((a, b) => used(b) - used(a) || (open
      ? b.worthSen - a.worthSen || b.usedSen - a.usedSen || b.leftSen - a.leftSen
      : b.usedSen - a.usedSen || b.worthSen - a.worthSen || b.leftSen - a.leftSen))
  const inUse = bars.filter(b => b.usedSen > 0).length
  return {
    totalSen: end.reliefSen,
    bars, lead: inUse ? Math.min(RELIEFS_SHOWN, inUse) : Math.min(RELIEFS_UNUSED_SHOWN, bars.length),
    automaticSen: end.reliefs.filter(r => r.automatic).reduce((n, r) => n + r.allowedSen, 0),
  }
}

/** What is left of a relief, and what using it would save. Once the year is over nothing more can be spent, so only what was missed is named. */
export function reliefRoom({ leftSen, worthSen, usedSen, capSen, overSen, parts }: ReliefBar, open: boolean): string | null {
  if (leftSen <= 0) return capSen !== null && usedSen >= capSen ? overSen > 0 ? `Used in full · ${rm(overSen)} over the limit does not count` : 'Used in full' : null
  // With limits inside, the room is not open to any one part, so it is never said as if it were.
  const left = `${rmAbout(leftSen)} ${open ? 'left' : 'not used'}${parts.length ? ' overall' : ''}`
  const worth = worthSen <= 0 ? '' : open ? `, worth up to ${rmAbout(worthSen)} in tax` : `, worth up to ${rmAbout(worthSen)}`
  return `${left}${worth}${parts.length ? ' · limits inside' : ''}`
}

export interface IncomeMonth {
  month: number
  paySen: number
  bonusSen: number
  /** Side work and other income: payments less costs, never below nothing. */
  sideSen: number
  /** After this month, so it is what the pay recorded would give, not what was paid. */
  ahead: boolean
}

type IncomeSource = Pick<YearView['sources'][number], 'kind' | 'pay' | 'events' | 'startDate' | 'endDate' | 'sen'>

/**
 * What the income recorded gives for each month of a year: monthly pay, bonuses, and other payments.
 * `charted` is false when nothing is dated, such as a year known only by totals, and then there is nothing to draw.
 */
export function incomeMonths(year: number, sources: readonly IncomeSource[], today: string): { months: IncomeMonth[], mostSen: number, totalSen: number, charted: boolean } {
  const months = Array.from({ length: 12 }, (_, i): IncomeMonth => {
    const month = i + 1
    const period = `${year}-${String(month).padStart(2, '0')}`
    const [first, last] = [`${period}-01`, `${period}-${String(new Date(Date.UTC(year, month, 0)).getUTCDate()).padStart(2, '0')}`]
    const dated = (kind: string, of: IncomeSource): number => of.events.filter(e => e.kind === kind && e.date.startsWith(period)).reduce((n, e) => n + e.amountSen, 0)
    let [paySen, bonusSen, sideSen] = [0, 0, 0]
    for (const source of sources) {
      if (source.kind === 'job') {
        // The pay in force at the end of the month is the month's pay.
        const line = payIn(year, source).filter(p => p.from <= last && (p.to === null || p.to >= first)).at(-1)
        paySen += line?.line.monthlySen ?? 0
        bonusSen += dated('bonus', source)
      }
      else sideSen += Math.max(0, dated('paid', source) - dated('cost', source))
    }
    return { month, paySen, bonusSen, sideSen, ahead: period > today.slice(0, 7) }
  })
  const mostSen = Math.max(...months.map(m => m.paySen + m.bonusSen + m.sideSen))
  return { months, mostSen, totalSen: sources.reduce((n, s) => n + s.sen, 0), charted: mostSen > 0 }
}

export const incomeMonthLabel = (m: IncomeMonth): string => {
  const parts = [...(m.paySen ? [`${rmAbout(m.paySen)} pay`] : []), ...(m.bonusSen ? [`${rmAbout(m.bonusSen)} bonus`] : []), ...(m.sideSen ? [`${rmAbout(m.sideSen)} other income`] : [])]
  return `${monthName(m.month)}: ${parts.join(', ') || 'nothing recorded'}${m.ahead && parts.length ? ', expected' : ''}`
}

/** How many rows the list of what is open shows before the rest is folded away. */
export const TODO_SHOWN = 3

export interface TodoWith {
  /** The question the card above the list is already asking, so it is not listed as well. */
  asked: YearView['next']['kind'] | null
  /** The timeline already leads to the EA form, or to the return that is due. */
  eaInTimeline: boolean
  dueInTimeline: boolean
  emails: number
  /** What is open that is not about the year: documents kept long enough, news about the rules. */
  notices: { title: string, description: string, to: string }[]
}

/** The findings of a year's check that Home shows in a place of its own, so the list does not say them again. */
const SHOWN_ELSEWHERE: Partial<Record<CheckKind, (w: TodoWith) => boolean>> = {
  // The suggested claims are listed under the list, with who each was for.
  suggestionsWaiting: () => true,
  whoUnanswered: () => true,
  // Offered where the income is.
  payslipsNoJob: () => true,
  questionsUnanswered: w => w.asked === 'question',
  detailsCarried: w => w.asked === 'checkDetails',
  incomeAmountMissing: w => w.asked === 'payMissing' || w.asked === 'sideIncomeMissing',
  sideWorkUnsorted: w => w.asked === 'regularMissing',
  eaMissing: w => w.asked === 'eaMissing' || w.eaInTimeline,
}

/**
 * What is still open, as rows that each lead to where it is done: emails first, then the year's check, what to fix before what to
 * look at, then notices. `lead` is what shows at once. What is only good to know, and anything past the first few, waits in `rest`.
 */
export function todoRows(findings: readonly ShownFinding[], w: TodoWith): { lead: CheckRow[], rest: CheckRow[] } {
  const open = findings.filter(f => !SHOWN_ELSEWHERE[f.kind]?.(w) && !(f.kind === 'notFiled' && w.dueInTimeline && !f.action.year))
  const row = (f: ShownFinding, i: number): CheckRow => ({ key: `${f.kind}-${i}`, title: f.title, detail: f.detail, to: f.action.to, ...(f.action.year ? { year: f.action.year } : {}) })
  const acts = bySeverity(open.filter(f => f.severity !== 'fyi')).map(row)
  const all: CheckRow[] = [
    ...(w.emails ? [{ key: 'emails', title: `${plural(w.emails, 'email')} to look at`, detail: 'Found in your mailbox. Choose which to keep.', to: '/emails' }] : []),
    ...acts,
    ...w.notices.map((n): CheckRow => ({ key: `notice-${n.title}`, title: n.title, detail: n.description, to: n.to })),
  ]
  return { lead: all.slice(0, TODO_SHOWN), rest: [...all.slice(TODO_SHOWN), ...open.filter(f => f.severity === 'fyi').map(row)] }
}

/** Ideas Home already shows another way: the suggestions have their own list, and room left in a relief is what the chart draws. */
const IDEAS_SHOWN_ELSEWHERE: readonly Idea['kind'][] = ['confirmSuggestions', 'roomLeft', 'topUp']
/** The idea worth the most tax that Home does not already show. Null when there is none. */
export const topIdea = (ideas: readonly Idea[]): Idea | null => ideas.find(i => !IDEAS_SHOWN_ELSEWHERE.includes(i.kind)) ?? null
