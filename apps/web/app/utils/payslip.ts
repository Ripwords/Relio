import type { DocumentItem } from '~~/server/services/documents'
import { rm } from './format'

type Pay = NonNullable<DocumentItem['pay']>

const monthName = new Intl.DateTimeFormat('en-MY', { month: 'long', timeZone: 'UTC' })

/** What a pay document is, in words. The year is left out when the date shown beside it already says it. */
export function payWhat(pay: Pay, date: string | null): string {
  if (pay.form === 'EA') return `EA form for ${pay.year}`
  const name = pay.form === 'payslip' ? 'Payslip' : 'Pay statement'
  if (!pay.period) return name
  const [year = ''] = pay.period.split('-')
  return `${name} for ${monthName.format(new Date(`${pay.period}-01`))}${date?.startsWith(year) ? '' : ` ${year}`}`
}

/** What was taken from the pay. Each amount holds together when the line wraps. */
export const payFigures = (pay: Pay): string[] => ([['tax', pay.pcbSen], ['EPF', pay.epfSen], ['SOCSO', pay.socsoSen]] as const)
  .flatMap(([name, sen]) => sen === null ? [] : [`${name} ${rm(sen).replace(/ /g, '\u00A0')}`])
