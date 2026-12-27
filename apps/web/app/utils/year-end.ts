import type { ReliefResult } from '@relio/tax-engine'
import type { YearView } from '~~/server/services/year'
import { oftenPaid, savings } from '../../shared/year-end'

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
