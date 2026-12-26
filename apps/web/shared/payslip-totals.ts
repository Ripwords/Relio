/** What an employer takes from pay, as kept for a job and a year. */
export const PAY_FIGURES = ['pcbSen', 'epfSen', 'socsoSen'] as const
export type PayFigure = typeof PAY_FIGURES[number]
export type PayFigures = Record<PayFigure, number | null>

/**
 * What a job's payslips can do for its year's figures.
 * `incomplete`: not every month is read, the year is still running, or no payslip showed a figure.
 * `use`: nothing is entered where they would go. `update`: they would replace figures in use.
 * `matches`: the figures in use are what the payslips add up to. `ea`: they differ, and the EA form's figures stay.
 */
export type TotalsOffer =
  | { state: 'incomplete' | 'matches' | 'ea' }
  | { state: 'use' | 'update', write: Partial<Record<PayFigure, number>>, previous: Partial<PayFigures> }

/**
 * Decides what accepting the payslip totals would write. A figure no payslip showed is never written.
 * Once the EA form is entered its figures are the final ones, so only what it left empty is filled.
 */
export function totalsOffer(slips: PayFigures & { complete: boolean }, stored: PayFigures, fromEa: boolean): TotalsOffer {
  const known = PAY_FIGURES.filter(key => slips[key] !== null)
  if (!slips.complete || !known.length) return { state: 'incomplete' }
  const differing = known.filter(key => slips[key] !== stored[key])
  if (!differing.length) return { state: 'matches' }
  const keys = fromEa ? differing.filter(key => stored[key] === null) : differing
  if (!keys.length) return { state: 'ea' }
  const write: Partial<Record<PayFigure, number>> = {}
  const previous: Partial<PayFigures> = {}
  for (const key of keys) {
    const sen = slips[key]
    if (sen === null) continue
    write[key] = sen
    previous[key] = stored[key]
  }
  return { state: keys.every(key => stored[key] === null) ? 'use' : 'update', write, previous }
}
