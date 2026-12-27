import type { DocumentItem } from '~~/server/services/documents'
import type { JobPayslips, PayslipMonth } from '~~/server/services/payslips'
import type { YearView } from '~~/server/services/year'
import type { PayGap, PayLine } from '../../shared/pay-levels'
import { PAY_FIGURES, disagreeWhat, type PayFigure, type TotalsOffer } from '../../shared/payslip-totals'
import type { JobOffer } from '../../shared/payslip-jobs'
import { monthName, plural, rm, shortDay } from './format'

type Pay = NonNullable<DocumentItem['pay']>

/** What a pay document is, in words. The year is left out when the date shown beside it already says it. */
export function payWhat(pay: Pay, date: string | null): string {
  if (pay.form === 'EA') return `EA form for ${pay.year}`
  const name = pay.form === 'payslip' ? 'Payslip' : 'Pay statement'
  if (!pay.period) return name
  const [year = '', month] = pay.period.split('-')
  return `${name} for ${monthName(Number(month))}${date?.startsWith(year) ? '' : ` ${year}`}`
}

/** An amount that holds together when its line wraps. */
const whole = (sen: number): string => rm(sen).replace(/ /g, '\u00A0')

/** What was taken from the pay. Each amount holds together when the line wraps. */
export const payFigures = (pay: Pick<Pay, 'pcbSen' | 'epfSen' | 'socsoSen'>): string[] => ([['tax', pay.pcbSen], ['EPF', pay.epfSen], ['SOCSO', pay.socsoSen]] as const)
  .flatMap(([name, sen]) => sen === null ? [] : [`${name} ${whole(sen)}`])

/** How many of a job's payslips are kept, and what they add up to. A figure some month lacks has no total, so it is not here. */
export const payslipLine = (job: Pick<JobPayslips, 'found' | 'expected' | PayFigure>): string => [`${job.found} of ${plural(job.expected, 'payslip')}`, ...payFigures(job)].join(' · ')

/** The months with more than one payslip counted, such as pay and a bonus paid apart, so the person can see they were added. Null when there are none. */
export function addedLine({ months }: Pick<JobPayslips, 'months'>): string | null {
  return months.flatMap((m, i) => m.state === 'found' && m.slips > 1 ? [`${monthName(i + 1)}: ${m.slips} payslips added together.`] : []).join(' ') || null
}

/** What the person presses to say a month's payslips are not one read twice. */
export const separateLabel = (slips: number): string => slips === 2 ? 'They are two payslips' : 'They are separate payslips'

type Pair = PayslipMonth['apart'][number]
const samePair = (one: Pair, other: Pair): boolean => one.a === other.a && one.b === other.b

/** One thing the person said that adds payslips together, with exactly the pairs its Undo forgets and the payslips it is about. */
export interface ApartLine { month: number, text: string, pairs: Pair[], open: { label: string, id: string }[] }

/**
 * What adds a month's payslips together only because the person said they are separate, each line with exactly what its Undo forgets.
 * It stays on the card for as long as that holds: it changes a tax figure, so the way back must not vanish with a message.
 * `pressed` is the pairs the last press on this card created, while the card remembers it: they are undone together, as they were said.
 * Every other pair has a line of its own, because nothing kept says which were said together, or whether it was here or in Records.
 */
export function apartLines({ months }: Pick<JobPayslips, 'months'>, pressed: readonly Pair[] = []): ApartLine[] {
  return months.flatMap((m, i): ApartLine[] => {
    if (!m.apart.length || m.state !== 'found') return []
    const name = monthName(i + 1)
    const whole = pressed.length > 1 && pressed.every(p => m.apart.some(pair => samePair(pair, p)))
    const lines: ApartLine[] = whole ? [{ month: i + 1, text: `${name}: counted as ${m.slips} separate payslips, because you said so.`, pairs: [...pressed], open: [] }] : []
    // Numbered as the month lists them, the one read last first. One that is not listed, such as one filed under another year, comes after.
    const order = [...new Set([...m.documentIds, ...m.apart.flatMap(({ a, b }) => [a, b])])]
    const only = m.apart.length === 1 && m.slips === 2 && order.length === 2
    const each = m.apart.filter(pair => !whole || !pressed.some(p => samePair(pair, p)))
      .map(pair => ({ pair, at: [order.indexOf(pair.a) + 1, order.indexOf(pair.b) + 1].sort((x, y) => x - y) }))
      .sort((x, y) => (x.at[0] ?? 0) - (y.at[0] ?? 0) || (x.at[1] ?? 0) - (y.at[1] ?? 0))
    return [...lines, ...each.map(({ pair, at }): ApartLine => ({
      month: i + 1, pairs: [pair], open: at.map(n => ({ label: `Open payslip ${n}`, id: order[n - 1] ?? '' })),
      text: only ? `${name}: counted as 2 separate payslips, because you said so.` : `${name}: payslips ${at.join(' and ')} are counted as separate, because you said so.`,
    }))]
  })
}

/** The months a payslip is due for and not kept, or null when there are none. */
export function missingMonths({ months }: Pick<JobPayslips, 'months'>): string | null {
  const missing = months.flatMap((m, i) => m.state === 'missing' ? [monthName(i + 1)] : [])
  return missing.length ? `Missing: ${missing.join(', ')}` : null
}

/** One thing the payslips show: a monthly pay with the month it starts, or the day when the job started inside the month, or a bonus with its month. */
export const payLineText = (line: Pick<PayLine, 'kind' | 'month' | 'amountSen' | 'date'>): string => line.kind === 'bonus'
  ? `Bonus ${rm(line.amountSen)} in ${monthName(line.month)}`
  : `${rm(line.amountSen)} a month from ${line.date.endsWith('-01') ? monthName(line.month) : shortDay(line.date)}`

/** How a line stands to the records: already there, new, or in place of what was entered, which is named so nothing is written over unseen. */
export const payLineNote = (line: Pick<PayLine, 'differs' | 'replaces'>): string => !line.differs ? 'Recorded'
  : line.replaces.length ? `Replaces ${listed(line.replaces.map(rm), 'and')}` : 'New'

/** What was taken, for the message that offers Undo: the one line as the card words it, or how many of each, since the card now lists them. */
export function takenLine(lines: readonly Pick<PayLine, 'kind' | 'month' | 'amountSen' | 'date'>[]): string {
  const [only, ...more] = lines
  if (only && !more.length) return payLineText(only)
  const bonuses = lines.filter(l => l.kind === 'bonus').length
  return listed([...(lines.length > bonuses ? [plural(lines.length - bonuses, 'pay line')] : []), ...(bonuses ? [plural(bonuses, 'bonus', 'bonuses')] : [])], 'and')
}

/** For pay too irregular to have levels: what the payslips add up to, and what the records give for the same months. "So far" until no more are coming. */
export const payGapLine = (gap: Pick<PayGap, 'payslipsSen' | 'recordedSen' | 'bonuses'>, over: boolean): string =>
  `Payslips${over ? '' : ' so far'}: ${whole(gap.payslipsSen)}. Typed pay${gap.bonuses ? ' and bonuses give' : ' gives'} ${whole(gap.recordedSen)} for those months.`

/** What was taken, for the message that offers Undo: the one month by name, or how many. */
export function gapTakenLine({ months }: Pick<PayGap, 'months'>): string {
  const [only, ...more] = months
  return only && !more.length ? `Pay for ${monthName(only.month)}` : `Pay for ${plural(months.length, 'month')}`
}

/** Ends a sentence that closes with a name, without a second full stop after "Sdn. Bhd.". */
export const endSentence = (text: string): string => /[.!?]$/.test(text) ? text : `${text}.`

const figureName: Record<PayFigure, string> = { pcbSen: 'tax', epfSen: 'EPF', socsoSen: 'SOCSO' }
const listed = (words: string[], last: string): string => words.length > 1 ? `${words.slice(0, -1).join(', ')} ${last} ${words.at(-1)}` : words[0] ?? ''

/** The figures an offer would count, with what each replaces when something is already there. Null when there is nothing to accept. */
export function offerLine(offer: TotalsOffer): string | null {
  if (!('write' in offer)) return null
  return PAY_FIGURES.flatMap((key) => {
    const sen = offer.write[key]
    if (sen === undefined) return []
    const was = offer.previous[key]
    const from = offer.state === 'update' ? `${was == null ? 'none' : whole(was)} → ` : ''
    return [`${figureName[key]} ${from}${whole(sen)}`.replace(/^t/, 'T')]
  }).join(' · ')
}

/** Which payslips lack a figure, in words: one month's, a few named, or how many. Null when none lacks it, or none shows it at all. */
export function lackingWhere({ found, lacking }: Pick<JobPayslips, 'found' | 'lacking'>, key: PayFigure): string | null {
  const months = lacking[key]
  if (!months.length || months.length >= found) return null
  if (months.length === 1) return `${monthName(months[0] ?? 0)}\u2019s payslip`
  return months.length <= 3 ? `the payslips for ${listed(months.map(monthName), 'and')}` : `${months.length} payslips`
}

/** The figures that only some payslips show, with which payslips lack each. They have no total until those are read again. Null when there are none. */
export function lackingLine(slips: Pick<JobPayslips, 'found' | 'lacking'>): string | null {
  return PAY_FIGURES.flatMap((key) => {
    const where = lackingWhere(slips, key)
    return where ? [`${figureName[key]} is missing on ${where}, so it is left out.`.replace(/^t/, 'T')] : []
  }).join(' ') || null
}

/** What a month's box says to someone who cannot see it. */
export function monthState({ state, slips }: Pick<JobPayslips['months'][number], 'state' | 'slips'>): string {
  if (state === 'found') return slips > 1 ? `${slips} payslips kept, added together` : 'payslip kept'
  return state === 'disagree' ? `${slips} payslips that disagree` : state === 'missing' ? 'payslip missing' : 'none expected'
}

/**
 * The figures the totals leave out, each with why: some payslips lack it, so adding the rest would pass part of a year off as
 * the whole, or no payslip showed it at all. Accepting the totals writes none of these. Null when every payslip shows every figure.
 */
export function unknownLine(slips: Pick<JobPayslips, 'found' | 'lacking'>): string | null {
  const partial = lackingLine(slips)
  const unknown = PAY_FIGURES.filter(key => slips.found > 0 && slips.lacking[key].length >= slips.found).map(key => figureName[key])
  const none = unknown.length ? [`No payslip showed ${listed(unknown, 'or')}, so ${unknown.length > 1 ? 'those figures are left as they are' : 'that figure is left as it is'}.`] : []
  return [...(partial ? [partial] : []), ...none].join(' ') || null
}

interface Way { path: string, query?: Record<string, string>, hash?: string }
export interface PcbPrompt {
  /** What is known, in plain words. */
  lead: string | null
  /** The one step that gets the figure. Null while there is nothing the person can do yet. */
  link: { label: string, to: Way } | null
  after: string | null
  /** Where the year's total can be typed instead, when the step above is not the only way. */
  typeIt: Way | null
}

/**
 * What Home says while a job has no figure for the tax taken from its pay.
 * A year still running cannot have that figure, so it is told what is known and asked for nothing.
 */
export function pcbPrompt({ missingPcb, payslips, unreadPayslips }: Pick<YearView, 'missingPcb' | 'payslips' | 'unreadPayslips'>): PcbPrompt | null {
  const job = missingPcb[0]
  if (!job) return null
  const slips = payslips.find(p => p.sourceId === job.id)
  const edit: Way = { path: '/income', query: { change: 'edit', source: job.id } }
  const after = 'Then you can see if you will get a refund.'
  const card: Way = { path: '/income', hash: `#income-${job.id}` }
  const disagree = slips ? disagreeWhat(slips.months) : null
  // Some payslips show the tax and others do not, so what was taken cannot be added up.
  const lacks = slips ? lackingWhere(slips, 'pcbSen') : null
  if (!slips || (!slips.found && !disagree) || (slips.complete && slips.pcbSen === null)) return { lead: lacks ? `Tax is missing on ${lacks}.` : null, link: { label: `Add the PCB taken by ${job.name}`, to: edit }, after, typeIt: null }
  if (slips.complete) return { lead: `All ${plural(slips.found, 'payslip')} from ${job.name} are read.`, link: { label: 'Use their totals', to: card }, after, typeIt: null }
  if (!slips.over) {
    if (disagree) return { lead: disagree, link: { label: 'Open them to check', to: card }, after: null, typeIt: null }
    const from = plural(slips.found, 'payslip')
    const lead = lacks ? `Tax is missing on ${lacks}, so the tax taken so far is not known.`
      : slips.pcbSen === null ? `No tax taken from pay so far, on ${from}.` : `${whole(slips.pcbSen)} tax taken from pay so far, from ${from}.`
    return { lead, link: null, after: null, typeIt: null }
  }
  const missing = slips.months.flatMap((m, i) => m.state === 'missing' ? [monthName(i + 1)] : [])
  const read = `${slips.found} of ${plural(slips.expected, 'payslip')} from ${job.name} read.`
  // Two payslips that may be one are settled first: until then that month is not counted at all.
  if (disagree) return { lead: `${read} ${disagree}`, link: { label: 'Open them to check', to: card }, after, typeIt: edit }
  const few = missing.length > 0 && missing.length <= 3
  if (unreadPayslips > 0) {
    const gap = few ? `${listed(missing, 'and')} ${missing.length > 1 ? 'are' : 'is'} missing.` : `${plural(slips.expected - slips.found, 'month')} are missing.`
    return { lead: `${read} ${gap}`, link: { label: `Go to ${plural(unreadPayslips, 'unread payslip')}`, to: { path: '/records', query: { show: 'payslips' } } }, after, typeIt: edit }
  }
  return { lead: read, link: { label: few ? `Add ${listed(missing, 'and')}` : `Add the other ${plural(slips.expected - slips.found, 'payslip')}`, to: { path: '/add' } }, after, typeIt: edit }
}

const shortMonth = (period: string): string => monthName(Number(period.slice(5, 7))).slice(0, 3)

/** What a job offered from payslips is made of: "9 payslips, Jan to Sep 2026 · RM 54,000 so far", with the pay of its latest year. */
export function jobOfferLine({ documentIds, first, last, years }: Pick<JobOffer, 'documentIds' | 'first' | 'last' | 'years'>, today: string): string {
  const [from, to] = [first.slice(0, 4), last.slice(0, 4)]
  const span = first === last ? `${shortMonth(first)} ${from}` : from === to ? `${shortMonth(first)} to ${shortMonth(last)} ${to}` : `${shortMonth(first)} ${from} to ${shortMonth(last)} ${to}`
  const latest = years.at(-1)
  const several = years.length > 1
  const pay = latest && latest.grossSen > 0 ? ` · ${rm(latest.grossSen)}${several ? ` in ${latest.year}` : ''}${String(latest.year) === today.slice(0, 4) ? ' so far' : ''}` : ''
  return `${plural(documentIds.length, 'payslip')}, ${span}${pay}`
}
