import type { ReliefResult } from '@relio/tax-engine'
import type { YearView } from '~~/server/services/year'
import type { Owed } from '~~/server/services/settling'
import { payIn } from '../../shared/pay'
import { disagreeWhat } from '../../shared/payslip-totals'
import { claimTarget, estimateRange } from '../../shared/year-summary'
import { day, monthName, plural, rmAbout, shortDay } from './format'
import { pcbPrompt } from './payslip'
import { waitingLine } from './records'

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
export function stepText(step: CycleStep, view: Pick<YearView, 'year' | 'form' | 'due' | 'dueOnline'>): { label: string, note: string | null } {
  const form = `Form ${view.form}`
  switch (step.key) {
    case 'spend': return { label: `Last day to spend for ${view.year} reliefs`, note: null }
    case 'ea': return { label: 'EA form from your employer', note: null }
    case 'opens': return { label: 'e-Filing opens', note: null }
    case 'late': return { label: `${form} was due by ${day(step.date)}`, note: 'If you have filed it, mark it as filed. If not, file it soon, because LHDN can charge a penalty.' }
    case 'due': {
      if (step.date !== view.due) return { label: `${form} due through e-Filing`, note: `The paper form was due on ${shortDay(view.due)}.` }
      return { label: `${form} due`, note: view.dueOnline && view.dueOnline !== view.due ? `e-Filing is accepted until ${shortDay(view.dueOnline)}.` : null }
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
}

/** How many reliefs the chart shows before the rest is folded away. */
export const RELIEFS_SHOWN = 5

type ReliefView = Pick<YearView, 'confirmed' | 'possible' | 'claimable' | 'filed'>

/**
 * The reliefs this person can use, each with what is used of its limit. `open`: the year can still be spent in, so the room worth
 * the most tax comes first. Otherwise what was used comes first. `lead` is how many of them matter: used, or still worth something.
 */
export function reliefBars(view: ReliefView, open: boolean): { bars: ReliefBar[], lead: number, automaticSen: number } {
  // The lower figure's reliefs, as the Year page lists them. A filed year shows the records as they stand.
  const end = view.filed || view.possible.taxSen > view.confirmed.taxSen ? view.confirmed : view.possible
  const bars = end.reliefs
    .filter((r: ReliefResult) => !r.automatic && r.status !== 'notEligible' && (r.allowedSen > 0 || r.leftSen > 0))
    .map((r): ReliefBar => ({
      code: claimTarget(r, view.claimable), name: r.name, usedSen: r.allowedSen, capSen: r.capSen, leftSen: r.leftSen, worthSen: r.couldSaveSen,
      share: r.capSen ? Math.min(100, r.allowedSen / r.capSen * 100) : r.allowedSen > 0 ? 100 : 0,
    }))
    .sort((a, b) => open
      ? b.worthSen - a.worthSen || b.usedSen - a.usedSen || b.leftSen - a.leftSen
      : b.usedSen - a.usedSen || b.worthSen - a.worthSen || b.leftSen - a.leftSen)
  const matter = bars.filter(b => b.usedSen > 0 || b.worthSen > 0).length
  return {
    bars, lead: Math.min(RELIEFS_SHOWN, matter || bars.length),
    automaticSen: end.reliefs.filter(r => r.automatic).reduce((n, r) => n + r.allowedSen, 0),
  }
}

/** What is left of a relief, and what using it would save. Once the year is over nothing more can be spent, so only what was missed is named. */
export function reliefRoom({ leftSen, worthSen, usedSen, capSen }: ReliefBar, open: boolean): string | null {
  if (leftSen <= 0) return capSen !== null && usedSen >= capSen ? 'Used in full' : null
  if (worthSen <= 0) return `${rmAbout(leftSen)} ${open ? 'left' : 'not used'}`
  return open ? `${rmAbout(leftSen)} left, worth up to ${rmAbout(worthSen)} in tax` : `${rmAbout(leftSen)} not used, worth up to ${rmAbout(worthSen)}`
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

interface Way { path: string, query?: Record<string, string>, hash?: string }
export interface Todo {
  key: string
  label: string
  detail: string | null
  /** Where it is done. Without one, `year` is the year to open instead. */
  to: Way | null
  year?: number
  icon: string
  warning: boolean
}

export interface TodoExtras {
  today: string
  /** What the card above the list is already asking, so it is not asked twice. */
  asked: YearView['next']['kind'] | null
  /** The job whose EA form the timeline already leads to. */
  eaInTimeline: string | null
  emails: number
  /** The address of a mailbox whose password stopped working. */
  lockedMailbox: string | null
  notices: { title: string, description: string, to: string }[]
}

type TodoView = Pick<YearView, 'year' | 'filed' | 'next' | 'unsorted' | 'recordsWaiting' | 'payslips' | 'sources' | 'missingPcb' | 'unreadPayslips' | 'missingEa' | 'carriedFrom' | 'questions' | 'person' | 'unfiledYear'>

const settingsWay = (to: string): Way => {
  const [path = '/settings', hash] = to.split('#')
  return hash ? { path, hash: `#${hash}` } : { path }
}

/** Everything still open for a year, each with the one place it is done. Empty when nothing waits. */
export function todoItems(view: TodoView, extras: TodoExtras): Todo[] {
  const items: Todo[] = []
  const add = (key: string, label: string, to: Way | null, icon: string, more: Partial<Todo> = {}): void => { items.push({ key, label, detail: null, to, icon, warning: false, ...more }) }
  const over = extras.today > lastSpendingDay(view.year)
  const needs: Way = { path: '/records', query: { show: 'needs' } }

  if (extras.emails) add('emails', `${plural(extras.emails, 'email')} to look at`, { path: '/emails' }, 'i-lucide-mail')
  const waiting = waitingLine(view.recordsWaiting)
  if (view.unsorted.length) add('sort', `${plural(view.unsorted.length, 'document')} to sort`, needs, 'i-lucide-file-question-mark', { detail: waiting && endsWithStop(waiting) })
  else if (waiting) add('records', endsWithStop(waiting), needs, 'i-lucide-receipt')

  for (const slips of view.payslips) {
    const job = view.sources.find(s => s.id === slips.sourceId)
    if (!job) continue
    const card: Way = { path: '/income', hash: `#income-${job.id}` }
    const disagree = disagreeWhat(slips.months)
    if (disagree) add(`disagree-${job.id}`, disagree, card, 'i-lucide-triangle-alert', { detail: job.name })
    const missing = slips.months.flatMap((m, i) => m.state === 'missing' ? [monthName(i + 1)] : [])
    // Someone who keeps no payslips at all is not missing any.
    if (slips.found && missing.length) {
      add(`payslips-${job.id}`, `${plural(missing.length, 'payslip')} missing from ${job.name}`, card, 'i-lucide-calendar-x', { detail: missing.length <= 4 ? missing.join(', ') : null })
    }
  }
  // A year still running has no figure for the tax taken from pay, so nothing is asked for.
  const pcb = over && !view.filed ? pcbPrompt(view) : null
  if (pcb?.link) add('pcb', pcb.link.label, pcb.link.to, 'i-lucide-banknote', { detail: pcb.lead })
  if (over && !view.filed) {
    for (const job of view.missingEa) {
      const asked = extras.asked === 'eaMissing' && view.next.kind === 'eaMissing' && view.next.sourceId === job.id
      if (asked || job.id === extras.eaInTimeline) continue
      add(`ea-${job.id}`, `Add the EA form from ${job.name}`, { path: '/income', query: { change: 'edit', source: job.id } }, 'i-lucide-file-text')
    }
  }
  const details: Way = { path: '/year', hash: '#details' }
  if (view.carriedFrom !== null && extras.asked !== 'checkDetails' && !view.filed) add('details', `Check your details for ${view.year}`, details, 'i-lucide-user-check', { detail: `Copied from ${view.carriedFrom}.` })
  const questions = view.questions.length + (view.person.maritalStatus === null ? 1 : 0) - (extras.asked === 'question' ? 1 : 0)
  if (questions > 0 && !view.filed) add('questions', `${plural(questions, extras.asked === 'question' ? 'more question' : 'question')} about you`, details, 'i-lucide-circle-help', { detail: 'Each answer can change what counts.' })
  if (view.next.kind === 'filedChanged') add('changed', 'Your records changed after you filed', { path: '/year', hash: '#file' }, 'i-lucide-git-compare', { detail: 'The filed figures are kept as they were.' })
  if (view.unfiledYear) add('unfiled', `${view.unfiledYear} is not marked as filed`, null, 'i-lucide-calendar-clock', { year: view.unfiledYear, warning: true, detail: 'Mark it if you filed it. If not, file it soon.' })
  if (extras.lockedMailbox) add('mailbox', 'Relio can no longer read your email', { path: '/settings', hash: '#email' }, 'i-lucide-mail-warning', { warning: true, detail: `Enter the password for ${extras.lockedMailbox} again.` })
  for (const notice of extras.notices) add(`notice-${notice.title}`, notice.title, settingsWay(notice.to), 'i-lucide-triangle-alert', { warning: true, detail: notice.description })
  return items
}

const endsWithStop = (text: string): string => `${text.charAt(0).toUpperCase()}${text.slice(1)}${/[.!?]$/.test(text) ? '' : '.'}`
