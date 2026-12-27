import type { SourceInYear } from '~~/server/services/income'
import type { PayPeriod } from '../../shared/pay'
import { day, monthName, plural, rm, shortDay } from './format'

// Prefer ongoing jobs and then the most recently ended ones. Keep the recorded order within other kinds.
export function incomeOrder(sources: readonly SourceInYear[]): SourceInYear[] {
  const jobs = sources.filter(s => s.kind === 'job').sort((a, b) =>
    (b.endDate ?? '9999').localeCompare(a.endDate ?? '9999') || b.startDate.localeCompare(a.startDate))
  return [...jobs, ...sources.filter(s => s.kind === 'side'), ...sources.filter(s => s.kind === 'other')]
}

/** A date box can hold a year that is still being typed, such as 0002. */
export const isDay = (date: string): boolean => date >= '1960-01-01'

/** "1 Jan to 30 Jun" or "from 1 Jul", with a year only where it is not the open one. */
export function periodText(from: string, to: string | null, year: number): string {
  const words = (date: string): string => date.startsWith(`${year}-`) ? shortDay(date) : day(date)
  return to === null ? `from ${words(from)}` : from === to ? words(from) : `${words(from)} to ${words(to)}`
}

const monthYear = (date: string): string => `${monthName(Number(date.slice(5, 7))).slice(0, 3)} ${date.slice(0, 4)}`
/** "Nov 2025 to Mar 2026", or "from Nov 2025" while it continues: the months an income runs over. */
export const runsText = (from: string, to: string | null): string =>
  to === null ? `from ${monthYear(from)}` : monthYear(from) === monthYear(to) ? monthYear(from) : `${monthYear(from)} to ${monthYear(to)}`

/** "RM 3,000 in 2025 · RM 5,000 in 2026 · RM 8,000 in all": what work paid over several years counts in each. */
export const yearsLine = (years: { year: number, sen: number }[]): string =>
  [...years.map(y => `${rm(y.sen)} in ${y.year}`), `${rm(years.reduce((n, y) => n + y.sen, 0))} in all`].join(' · ')

/** Pay lines that each cover one whole month of the year, such as payslip months recorded as paid. */
export interface MonthsPaid { ids: string[], first: number, last: number, totalSen: number }

/** Three or more whole single months read as one row, so a year of commission is not twelve rows. Fewer stay ordinary lines. */
export function monthsPaid(year: number, periods: PayPeriod<{ id: string, monthlySen: number }>[]): MonthsPaid | null {
  const whole = periods.flatMap(({ line, from, to }) => {
    const month = Number(from.slice(5, 7))
    const end = `${from.slice(0, 8)}${String(new Date(Date.UTC(year, month, 0)).getUTCDate()).padStart(2, '0')}`
    return from === `${year}-${from.slice(5, 7)}-01` && to === end ? [{ id: line.id, month, sen: line.monthlySen }] : []
  })
  const [first, last] = [whole[0], whole.at(-1)]
  if (whole.length < 3 || !first || !last) return null
  return { ids: whole.map(m => m.id), first: first.month, last: last.month, totalSen: whole.reduce((sum, m) => sum + m.sen, 0) }
}

/** "January to November", or with the count in front when months between them are not part of it. */
export function monthsPaidText({ ids, first, last }: MonthsPaid): string {
  const span = `${monthName(first)} to ${monthName(last)}`
  return ids.length === last - first + 1 ? span : `${plural(ids.length, 'month')}, ${span}`
}

export const incomeBasis = {
  ea: 'From the EA form', entered: 'Total entered by you', entries: 'Payments less costs', estimate: 'Estimated from pay', unknown: 'No amount yet',
} as const

export const incomeEvent = {
  rate: { label: 'New monthly pay', icon: 'i-lucide-trending-up' },
  bonus: { label: 'Bonus', icon: 'i-lucide-gift' },
  paid: { label: 'Payment', icon: 'i-lucide-arrow-down-left' },
  cost: { label: 'Cost', icon: 'i-lucide-arrow-up-right' },
} as const

/** Regular work is a business, taxed when the money is earned. Anything else is taxed when it is received. */
export const paidDateHelp = (business: boolean): string => business
  ? 'Use the day you finished or billed the work, or the day you were paid if that came first.'
  : 'Use the day you were paid.'
export const costDateHelp = 'Use the day you were charged. Count only what you spent to earn this income.'
/** Only a business loss comes off other income. */
export const lossText = (business: boolean): string => business
  ? 'This loss comes off your other income this year. Do not count equipment such as a laptop as a cost.'
  : 'This counts as RM 0. Only a loss from regular work comes off other income.'
/** A typed total is never a loss, because costs are needed to show one. */
export const totalHelp = (business: boolean): string =>
  `Take off what you spent to earn it. If you made a loss, ${business ? 'enter each payment and cost instead' : 'enter 0'}.`

export interface EaFigures { totalSen: number | null, pcbSen: number | null, epfSen: number | null, socsoSen: number | null }
