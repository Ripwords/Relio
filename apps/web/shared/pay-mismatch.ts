import type { SourceInYear } from '../server/services/income'
import type { PayslipMonth } from '../server/services/payslips'
import { payPeriods } from './pay'

export interface PayMismatch {
  /** The first month the payslips show this pay and the records another, 1 for January. */
  month: number
  /** The first day of that month, where the corrected pay starts. */
  from: string
  slipSen: number
  /** The monthly pay recorded for the latest of those months. */
  recordedSen: number
  /** The pay line to change, when one already starts in that month or covers it from the job's first day. Null when a new line is needed. */
  entryId: string | null
}

/**
 * Whether a job's latest payslips show a steady monthly pay that is not the one recorded.
 * It takes the same gross on two or more months in a row, ending with the latest payslip that shows one, and each of
 * those months recorded differently. One odd month, such as a bonus or unpaid leave, is never enough.
 * Nothing is said once the EA form's total is in use, because the pay lines are not counted then.
 */
export function payMismatch(
  year: number, months: readonly Pick<PayslipMonth, 'state' | 'grossSen'>[], source: Pick<SourceInYear, 'pay' | 'startDate' | 'endDate' | 'basis'>,
): PayMismatch | null {
  if (source.basis === 'ea' || !source.pay.length) return null
  const periods = payPeriods(source.pay, source.startDate, source.endDate)
  const firstDay = (month: number): string => `${year}-${String(month).padStart(2, '0')}-01`
  /** The pay line in force at the end of a month, or on the job's last day when that comes first. */
  const lineIn = (month: number) => {
    const end = new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10)
    const day = source.endDate !== null && source.endDate < end ? source.endDate : end
    return day < firstDay(month) ? undefined : periods.find(p => p.from <= day && (p.to === null || p.to >= day))
  }
  const grossOf = (month: number): number | null => {
    const slip = months[month - 1]
    return slip?.state === 'found' ? slip.grossSen : null
  }

  let latest = 12
  while (latest > 0 && grossOf(latest) === null) latest--
  const slipSen = grossOf(latest)
  if (slipSen === null) return null
  let first = latest + 1
  while (first > 1 && grossOf(first - 1) === slipSen && ![undefined, slipSen].includes(lineIn(first - 1)?.line.monthlySen)) first--
  if (latest - first + 1 < 2) return null

  const [start, last] = [lineIn(first), lineIn(latest)]
  if (!start || !last) return null
  return { month: first, from: firstDay(first), slipSen, recordedSen: last.line.monthlySen, entryId: start.from >= firstDay(first) ? start.line.id : null }
}
