import type { DocumentItem } from '~~/server/services/documents'
import type { JobPayslips } from '~~/server/services/payslips'
import type { YearView } from '~~/server/services/year'
import type { PayMismatch } from '../../shared/pay-mismatch'
import { PAY_FIGURES, type PayFigure, type PayFigures, type TotalsOffer } from '../../shared/payslip-totals'
import { monthName, plural, rm } from './format'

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

/** How many of a job's payslips are kept, and what they add up to. */
export const payslipLine = (job: JobPayslips): string => [`${job.found} of ${plural(job.expected, 'payslip')}`, ...payFigures(job)].join(' · ')

/** The months a payslip is due for and not kept, or null when there are none. */
export function missingMonths({ months }: Pick<JobPayslips, 'months'>): string | null {
  const missing = months.flatMap((m, i) => m.state === 'missing' ? [monthName(i + 1)] : [])
  return missing.length ? `Missing: ${missing.join(', ')}` : null
}

/** What the payslips show against the pay recorded, from the first month they disagree. */
export const mismatchLine = (m: Pick<PayMismatch, 'month' | 'slipSen' | 'recordedSen'>): string =>
  `Your payslips from ${monthName(m.month)} show ${rm(m.slipSen)} a month, not ${rm(m.recordedSen)}.`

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

/** The figures no payslip showed, which accepting the totals leaves alone. Null when every one was shown. */
export function unknownLine(slips: PayFigures): string | null {
  const unknown = PAY_FIGURES.filter(key => slips[key] === null).map(key => figureName[key])
  if (!unknown.length) return null
  return `No payslip showed ${listed(unknown, 'or')}, so ${unknown.length > 1 ? 'those figures are left as they are' : 'that figure is left as it is'}.`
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
  if (!slips?.found || (slips.complete && slips.pcbSen === null)) return { lead: null, link: { label: `Add the PCB taken by ${job.name}`, to: edit }, after, typeIt: null }
  if (slips.complete) return { lead: `All ${plural(slips.found, 'payslip')} from ${job.name} are read.`, link: { label: 'Use their totals', to: { path: '/income', hash: `#income-${job.id}` } }, after, typeIt: null }
  if (!slips.over) {
    const from = plural(slips.found, 'payslip')
    return { lead: slips.pcbSen === null ? `No tax taken from pay so far, on ${from}.` : `${whole(slips.pcbSen)} tax taken from pay so far, from ${from}.`, link: null, after: null, typeIt: null }
  }
  const missing = slips.months.flatMap((m, i) => m.state === 'missing' ? [monthName(i + 1)] : [])
  const read = `${slips.found} of ${plural(slips.expected, 'payslip')} from ${job.name} read.`
  const few = missing.length > 0 && missing.length <= 3
  if (unreadPayslips > 0) {
    const gap = few ? `${listed(missing, 'and')} ${missing.length > 1 ? 'are' : 'is'} missing.` : `${plural(slips.expected - slips.found, 'month')} are missing.`
    return { lead: `${read} ${gap}`, link: { label: `Go to ${plural(unreadPayslips, 'unread payslip')}`, to: { path: '/records', query: { show: 'payslips' } } }, after, typeIt: edit }
  }
  return { lead: read, link: { label: few ? `Add ${listed(missing, 'and')}` : `Add the other ${plural(slips.expected - slips.found, 'payslip')}`, to: { path: '/add' } }, after, typeIt: edit }
}
