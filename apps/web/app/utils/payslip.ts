import type { DocumentItem } from '~~/server/services/documents'
import type { JobPayslips } from '~~/server/services/payslips'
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

/** What was taken from the pay. Each amount holds together when the line wraps. */
export const payFigures = (pay: Pick<Pay, 'pcbSen' | 'epfSen' | 'socsoSen'>): string[] => ([['tax', pay.pcbSen], ['EPF', pay.epfSen], ['SOCSO', pay.socsoSen]] as const)
  .flatMap(([name, sen]) => sen === null ? [] : [`${name} ${rm(sen).replace(/ /g, '\u00A0')}`])

/** How many of a job's payslips are kept, and what they add up to. */
export const payslipLine = (job: JobPayslips): string => [`${job.found} of ${plural(job.expected, 'payslip')}`, ...payFigures(job)].join(' · ')

/** The months a payslip is due for and not kept, or null when there are none. */
export function missingMonths({ months }: Pick<JobPayslips, 'months'>): string | null {
  const missing = months.flatMap((m, i) => m.state === 'missing' ? [monthName(i + 1)] : [])
  return missing.length ? `Missing: ${missing.join(', ')}` : null
}
