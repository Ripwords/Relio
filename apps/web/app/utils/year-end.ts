import type { ReliefResult } from '@relio/tax-engine'
import type { YearView } from '~~/server/services/year'

/** Everyday spending people forget to claim, commonest first. */
const oftenPaid: { code: string, label: string }[] = [
  { code: 'INSURANCE_EDU_MEDICAL', label: 'Medical card or medical insurance' },
  { code: 'LIFESTYLE', label: 'Phone, computer, books or home internet' },
  { code: 'LIFESTYLE_SPORTS', label: 'Gym or sports' },
  { code: 'MEDICAL_CHECKUP', label: 'Medical check-up' },
  { code: 'MEDICAL_DENTAL', label: 'Dentist' },
  { code: 'PARENTS_MEDICAL', label: 'Medical costs for your parents' },
]
const savings: { code: string, label: string, catch: string }[] = [
  { code: 'PRS_ANNUITY', label: 'Private retirement scheme', catch: 'Mostly locked until you are 55.' },
  { code: 'EPF_VOLUNTARY', label: 'Extra EPF', catch: 'Mostly locked until you are 55.' },
  { code: 'SSPN', label: 'SSPN education savings', catch: 'Money you take out in the same year does not count.' },
]
const MOST_ASKED = 4

export interface YearEnd {
  paid: { code: string, label: string }[]
  save: { code: string, label: string, catch: string, leftSen: number, worthSen: number }[]
}

/** What can still lower this year's tax, in the last month it is possible. Null when there is nothing to say. */
export function yearEnd(view: YearView, today: string): YearEnd | null {
  if (!today.startsWith(`${view.year}-12-`) || !view.sources.length) return null
  // Without every pay figure, what each relief saves would be too low.
  if (view.sources.some(s => s.basis === 'unknown')) return null
  const all = view.possible.reliefs.flatMap(function within(r: ReliefResult): ReliefResult[] { return [r, ...r.children.flatMap(within)] })
  const open = (code: string): ReliefResult | undefined => all.find(r => r.code === code && r.status !== 'notEligible' && r.leftSen > 0 && r.couldSaveSen > 0)
  const paid = oftenPaid.filter(({ code }) => open(code)?.claimedSen === 0).slice(0, MOST_ASKED)
  const save = savings.filter(({ code }) => code !== 'SSPN' || view.children.length).flatMap((item) => {
    const relief = open(item.code)
    return relief ? [{ ...item, leftSen: relief.leftSen, worthSen: relief.couldSaveSen }] : []
  })
  return paid.length || save.length ? { paid, save } : null
}
