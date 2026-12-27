import { ringgit, type CheckRow, type CheckRowGroup } from './checks'

/** Every way to pay less tax that is worked out. Each figure comes from working the year out again with one thing changed. */
export const IDEA_KINDS = [
  'confirmSuggestions', 'unclaimedBills', 'roomLeft', 'mayHave', 'topUp', 'jointReturn', 'childClaim', 'spouseClaims', 'excessToSpouse',
] as const
export type IdeaKind = typeof IDEA_KINDS[number]

export interface Idea {
  kind: IdeaKind
  /** What to do, in eight words or fewer. */
  title: string
  /** One sentence, with the numbers. */
  detail: string
  /** Tax taken off: the estimate as it stands, minus the estimate with this done. For a couple, off both returns together. */
  savesSen: number
  /** What the person must do or spend. */
  needs: string
  /** What it costs, when it costs money. Zero when it costs nothing, null when it is not about money. */
  needsSen: number | null
  /** The last day it can be done. Null when there is none. */
  by: string | null
  action: { label: string, to: string }
}

export interface Savings {
  year: number
  /** Most tax saved first. Nothing worth less than MIN_SAVING_SEN, and no more than MOST_IDEAS unless more of them cost nothing. */
  ideas: Idea[]
  /** What all the ideas save together, when that can be worked out. It is the sum only when none of them overlap. */
  togetherSen: number | null
  /** The ideas share a limit or a tax band, or are different ways to do one thing, so their savings cannot be added up. */
  overlap: boolean
  /** Why there are no ideas, or what to know about tax still to pay. Not savings. */
  notes: string[]
}

/** An idea worth less than this is not worth the person's time. */
export const MIN_SAVING_SEN = 10_00
export const MOST_IDEAS = 8

export const savingRows = (ideas: readonly Idea[]): CheckRowGroup[] => ideas.length
  ? [{ heading: null, rows: ideas.map((idea, i): CheckRow => ({ key: `${idea.kind}-${i}`, title: idea.title, detail: `${idea.detail} ${idea.needs}.`, to: idea.action.to, amount: ringgit(idea.savesSen) })) }]
  : []

/** The line under the ideas: what they come to, and whether that is a sum. Null when there is nothing to add up. */
export function savingsTotal({ ideas, togetherSen, overlap }: Pick<Savings, 'ideas' | 'togetherSen' | 'overlap'>): string | null {
  if (ideas.length < 2) return null
  if (!overlap && togetherSen !== null) return `All of them together: ${ringgit(togetherSen)} off your tax.`
  return togetherSen === null
    ? 'These overlap, so the savings do not add up.'
    : `These overlap, so the savings do not add up. All of them together: ${ringgit(togetherSen)} off your tax.`
}

export const noIdeas = (year: number): string => `Nothing more would lower your tax for ${year}.`
