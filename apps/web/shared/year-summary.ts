import type { Assessment, BandTax, ReliefResult } from '@relio/tax-engine'
import type { YearTax, YearView } from '../server/services/year'
import { limitsInside } from './limits-inside'

/** Both ends of the estimate. The lower one also counts what is expected and not confirmed yet, and is never above the higher. */
export function estimateRange({ confirmed, possible }: { confirmed: Pick<Assessment, 'taxSen'>, possible: Pick<Assessment, 'taxSen'> }): { lowSen: number, highSen: number } {
  return { lowSen: Math.min(confirmed.taxSen, possible.taxSen), highSen: confirmed.taxSen }
}

/** The least share of the bar, out of 100, that a part with anything in it still gets, so a small one can be seen. */
export const MIN_SHARE = 4

/** How wide each amount is drawn, out of 100. Small ones are widened to the least width and the others give up the room. */
export function shares(amounts: readonly number[], min = MIN_SHARE): number[] {
  const total = amounts.reduce((n, a) => n + a, 0)
  if (total <= 0) return amounts.map(() => 0)
  const small = new Set<number>()
  // Widening one part narrows the rest, which can push another under the least width.
  for (let changed = true; changed;) {
    changed = false
    const [room, rest] = [100 - small.size * min, amounts.reduce((n, a, i) => small.has(i) ? n : n + a, 0)]
    amounts.forEach((a, i) => {
      if (a > 0 && !small.has(i) && a / rest * room < min) changed = !!small.add(i)
    })
  }
  const [room, rest] = [100 - small.size * min, amounts.reduce((n, a, i) => small.has(i) ? n : n + a, 0)]
  return amounts.map((a, i) => small.has(i) ? min : a > 0 ? a / rest * room : 0)
}

export interface RoomLeft {
  /** The relief a new claim goes under: this one, or the one inside it with the most room. */
  code: string
  name: string
  leftSen: number
  couldSaveSen: number
  /** Parts of it have lower limits of their own. */
  inside: boolean
}

/** The relief a new claim goes under: this one, or the one inside it with the most room. Null when no claim can be added under it. */
export function claimTarget(relief: ReliefResult, claimable: readonly string[]): string | null {
  if (claimable.includes(relief.code)) return relief.code
  const inside = relief.children.filter(c => c.leftSen > 0 && c.status !== 'notEligible').sort((a, b) => b.leftSen - a.leftSen)
  return inside.map(c => claimTarget(c, claimable)).find(code => code !== null) ?? null
}

/** The reliefs with the most tax still to save, most first. One that no claim can be added under is left out. */
export function stillToUse(reliefs: readonly ReliefResult[], claimable: readonly string[], limit = 3): RoomLeft[] {
  return reliefs
    .filter(r => !r.automatic && r.status !== 'notEligible' && r.leftSen > 0 && r.couldSaveSen > 0)
    .flatMap((r): RoomLeft[] => {
      const code = claimTarget(r, claimable)
      return code ? [{ code, name: r.name, leftSen: r.leftSen, couldSaveSen: r.couldSaveSen, inside: limitsInside(r).length > 0 }] : []
    })
    .sort((a, b) => b.couldSaveSen - a.couldSaveSen || b.leftSen - a.leftSen)
    .slice(0, limit)
}

/** `before`: a business loss and donations, which come off before any relief. */
export type SummaryPart = 'before' | 'reliefs' | 'taxed'
export interface SummarySegment { part: SummaryPart, sen: number, /** Its width in the bar, out of 100. */ share: number }

export interface YearSplit {
  kind: 'split'
  /** These are the figures of the return that was filed, not an estimate. */
  filed: boolean
  incomeSen: number
  lossSen: number
  donationsSen: number
  /** The loss and the donations together. */
  beforeSen: number
  /** The income that reliefs keep from being taxed. Never more than there is income for. */
  coveredSen: number
  taxedSen: number
  /** The parts of the income that have anything in them, in the order they come off. */
  segments: SummarySegment[]
  tax: { lowSen: number, highSen: number }
  bandTaxSen: number
  rebates: Assessment['rebates']
  /** How the tax before rebates falls into the bands. Null when the rates have changed since the year was filed. */
  bands: BandTax[] | null
  /** Up to three reliefs worth adding to. Empty once the year is filed. */
  room: RoomLeft[]
}

/**
 * What the top of the Year page says.
 * `noIncome`: nothing is recorded. `noAmount`: income is recorded, without any amount yet.
 * `zero`: the income comes to nothing. `onSpouse`: it was filed on the spouse's return, where the tax is.
 */
export type YearSummary = { kind: 'noIncome' | 'noAmount' | 'zero' | 'onSpouse' } | YearSplit

type Figures = Pick<Assessment, 'incomeSen' | 'lossSen' | 'donations' | 'reliefSen' | 'chargeableSen' | 'bandTaxSen' | 'rebates'>
type Seen = Pick<YearView, 'confirmed' | 'possible' | 'filed' | 'taxBands' | 'claimable'> & { sources: Pick<YearView['sources'][number], 'basis'>[] }

/** Where the income of a year goes: off before reliefs, covered by reliefs, or taxed. An estimate is split as its lower figure is. */
export function yearSummary(view: Seen): YearSummary {
  const split = (a: Figures, tax: YearSplit['tax'], bands: BandTax[] | null, room: RoomLeft[]): YearSummary => {
    if (a.incomeSen <= 0) return { kind: view.sources.some(s => s.basis === 'unknown') ? 'noAmount' : 'zero' }
    const [lossSen, donationsSen, taxedSen] = [a.lossSen, a.donations.allowedSen, a.chargeableSen]
    const beforeSen = lossSen + donationsSen
    const coveredSen = a.incomeSen - beforeSen - taxedSen
    const parts = ([['before', beforeSen], ['reliefs', coveredSen], ['taxed', taxedSen]] as const).filter(([, sen]) => sen > 0)
    const widths = shares(parts.map(([, sen]) => sen))
    return {
      kind: 'split', filed: !!view.filed, incomeSen: a.incomeSen, lossSen, donationsSen, beforeSen, coveredSen, taxedSen,
      segments: parts.map(([part, sen], i) => ({ part, sen, share: widths[i] ?? 0 })),
      tax, bandTaxSen: a.bandTaxSen, rebates: a.rebates, bands, room,
    }
  }
  const { filed } = view
  if (filed) return filed.figures ? split(filed.figures, { lowSen: filed.taxSen, highSen: filed.taxSen }, filed.figures.bands, []) : { kind: 'onSpouse' }
  if (!view.sources.length) return { kind: 'noIncome' }
  // The reliefs listed on the page are the lower figure's, so the split is too, unless what is only expected would raise the tax.
  const end = view.possible.taxSen <= view.confirmed.taxSen ? 'possible' : 'confirmed'
  return split(view[end], estimateRange(view), view.taxBands[end], stillToUse(view[end].reliefs, view.claimable))
}

export type YearBar = YearTax & { /** How long its bar is, out of 100, against the year with the most tax. */ width: number }

/** One bar for each year, to compare their tax. Empty until there are two years, because one has nothing to be compared with. */
export function yearBars(rows: readonly YearTax[]): YearBar[] {
  if (rows.length < 2) return []
  const most = Math.max(...rows.map(r => r.taxSen ?? 0))
  return rows.map(r => ({ ...r, width: r.taxSen && r.taxSen > 0 ? Math.max(MIN_SHARE, Math.round(r.taxSen / most * 100)) : 0 }))
}
