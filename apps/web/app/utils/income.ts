import { day, shortDay } from './format'

/** A date box can hold a year that is still being typed, such as 0002. */
export const isDay = (date: string): boolean => date >= '1960-01-01'

/** "1 Jan to 30 Jun" or "from 1 Jul", with a year only where it is not the open one. */
export function periodText(from: string, to: string | null, year: number): string {
  const words = (date: string): string => date.startsWith(`${year}-`) ? shortDay(date) : day(date)
  return to === null ? `from ${words(from)}` : from === to ? words(from) : `${words(from)} to ${words(to)}`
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
export const lossText = 'This counts as RM 0. Relio does not carry a loss to another year or take it off other income.'

export interface EaFigures { totalSen: number | null, pcbSen: number | null, epfSen: number | null, socsoSen: number | null }
