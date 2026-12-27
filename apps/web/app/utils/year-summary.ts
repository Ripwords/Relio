import type { BandTax } from '@relio/tax-engine'
import type { YearTax, YearView } from '~~/server/services/year'
import type { SummaryPart, YearSplit } from '../../shared/year-summary'
import { rm, rmAbout } from './format'

const listed = (words: string[]): string => new Intl.ListFormat('en', { type: 'conjunction', style: 'long' }).format(words).replace(/, and /, ' and ')

/** Why the estimate is a range and not one figure. */
export function estimateWhy({ suggested, claims }: { suggested: unknown[], claims: { status: string }[] }): string {
  const parts = [
    ...(suggested.length ? ['the EPF and SOCSO expected from your pay'] : []),
    ...(claims.some(c => c.status === 'suggested') ? ['claims you have not confirmed yet'] : []),
  ]
  return `The lower figure counts ${parts.join(' and ')}.`
}

/** Whose tax a filed figure is, when two people are on one return. Null for a return of one's own. */
export function filedTogether({ filed, household }: Pick<YearView, 'filed' | 'household'>): string | null {
  const spouse = household?.spouseName ?? 'your spouse'
  if (filed?.type === 'joint') return `Together with ${spouse}, for both of you.`
  return filed?.type === 'jointWithSpouse' ? `Your income is on ${spouse}’s return, so the tax is there.` : null
}

/** What is left of a relief and what using it would save. Once the year is over, only receipts already paid for can still go in. */
export const roomLine = ({ leftSen, couldSaveSen, inside = false }: { leftSen: number, couldSaveSen: number, /** Parts of it have lower limits of their own, so the room is not open to any one of them. */ inside?: boolean }, ended?: number): string => ended
  ? `${rm(leftSen)} not used${inside ? ' overall, with limits inside' : ''}. Any ${ended} receipts you missed could save up to ${rmAbout(couldSaveSen)}.`
  : `${rm(leftSen)} left${inside ? ' overall' : ''}, worth up to ${rmAbout(couldSaveSen)} in tax${inside ? ' · limits inside' : ''}`

/** Filed figures are exact. An estimate with cents would claim too much. */
const money = (s: Pick<YearSplit, 'filed'>) => s.filed ? rm : rmAbout
const beforeName = (s: Pick<YearSplit, 'lossSen' | 'donationsSen'>): string => s.lossSen > 0 && s.donationsSen > 0 ? 'a business loss and donations' : s.lossSen > 0 ? 'a business loss' : 'donations'
const taxText = (s: YearSplit): string => {
  if (s.filed) return `Tax filed: ${rm(s.tax.highSen)}.`
  const [low, high] = [rmAbout(s.tax.lowSen), rmAbout(s.tax.highSen)]
  return high === rmAbout(0) ? 'No tax to pay.' : `Estimated tax: ${low === high ? high : `${low} to ${high}`}.`
}

/** The one sentence at the top of the Year page: where the income goes, and the tax. */
export function summaryHeadline(s: YearSplit): string {
  const amount = money(s)
  if (s.coveredSen === s.incomeSen) return `All ${amount(s.incomeSen)} of your income is covered by reliefs. ${taxText(s)}`
  const parts = [
    ...(s.beforeSen > 0 ? [`${amount(s.beforeSen)} is taken off by ${beforeName(s)}`] : []),
    ...(s.coveredSen > 0 ? [`${amount(s.coveredSen)} is covered by reliefs`] : []),
    s.taxedSen > 0 ? `${amount(s.taxedSen)} is taxed` : 'none is taxed',
  ]
  return `Of ${amount(s.incomeSen)} income, ${listed(parts)}. ${taxText(s)}`
}

const partLabel = (s: YearSplit, part: SummaryPart): string =>
  part === 'reliefs' ? 'Covered by reliefs' : part === 'taxed' ? 'Taxed' : beforeName(s).replace(/^a b/, 'B').replace(/^d/, 'D')

/** The parts of the bar in words, with their amounts, so the picture is never the only place they are. */
export const summaryLegend = (s: YearSplit): { part: SummaryPart, label: string, amount: string }[] =>
  s.segments.map(({ part, sen }) => ({ part, label: partLabel(s, part), amount: money(s)(sen) }))

/** The bar, for someone who cannot see it. */
export const summaryBarLabel = (s: YearSplit): string =>
  `Income of ${money(s)(s.incomeSen)}: ${summaryLegend(s).map(l => `${l.amount} ${l.label.toLowerCase()}`).join(', ')}.`

/** "19%" or "19.5%". */
const percent = (rateBp: number): string => `${rateBp / 100}%`

/** One band of the tax rates, as far as the taxed income reaches into it. */
export const bandLine = (band: BandTax, index: number): string => `${index === 0 ? 'First' : 'Next'} ${rm(band.amountSen)} at ${percent(band.rateBp)}`

export interface SummaryRow { label: string, amount: string, strong?: boolean }

/** How the tax is worked out: each band the taxed income reaches, then the rebates, then what is left. */
export function summaryRows(s: YearSplit): SummaryRow[] {
  const rebates = ([['Rebate for yourself', s.rebates.selfSen], ['Rebate for your spouse', s.rebates.spouseSen], ['Zakat', s.rebates.zakatSen], ['Departure levy', s.rebates.levySen]] as const)
    .filter(([, sen]) => sen > 0)
  return [
    ...(s.bands ?? []).map((band, i) => ({ label: bandLine(band, i), amount: rm(band.taxSen) })),
    ...(rebates.length ? [{ label: 'Tax before rebates', amount: rm(s.bandTaxSen) }, ...rebates.map(([label, sen]) => ({ label, amount: rm(-sen) }))] : []),
    { label: 'Tax for the year', amount: money(s)(s.tax.lowSen), strong: true },
  ]
}

/** One year of the chart of tax by year, in words. What was filed is exact. An estimate with cents would claim too much. */
export function yearBarLine({ taxSen, reliefSen, filed }: Pick<YearTax, 'taxSen' | 'reliefSen' | 'filed'>): string {
  if (taxSen === null) return filed ? 'Filed on your spouse’s return' : 'Not worked out yet'
  const tax = taxSen === 0 ? 'No tax' : filed ? `${rm(taxSen)} tax filed` : `${rmAbout(taxSen)} estimated tax`
  return reliefSen === null ? tax : `${tax}, ${(filed ? rm : rmAbout)(reliefSen)} reliefs`
}
