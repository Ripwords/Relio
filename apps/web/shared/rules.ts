import type { Cap, Claimant, Predicate } from '@relio/tax-rules'

/** One condition. Any one of its parts is enough. */
export type Condition = Exclude<Predicate, { of: Predicate[] }>[]

/** What a person can change about a relief. The rest of the rule stays as it is. */
export interface ReliefFields {
  kind: 'relief'
  name: string
  limit: Cap
  covers: string | null
  notes: string | null
  /** Null: the rule does not say who it is for. */
  claimants: Claimant[] | null
  /** Every one must hold. */
  conditions: Condition[]
}
export interface RateFields { kind: 'rates', rates: { fromSen: number, rateBp: number }[] }
export interface RebateFields { kind: 'rebates', selfSen: number, spouseSen: number, incomeLimitSen: number }
export interface DonationFields { kind: 'donations', percentOfIncome: number }
export type RuleFields = ReliefFields | RateFields | RebateFields | DonationFields

/** One thing the person wants to do to a year's rules. */
export type RuleChange =
  | { action: 'change', target: string, fields: RuleFields }
  | { action: 'add', parent: string | null, fields: ReliefFields }
  | { action: 'off' | 'on', target: string }
  /** Takes every change to a built-in rule back. Removes an added relief, which must have no claims. */
  | { action: 'useShipped', target: string }
  /** Settles a conflict in favour of the person's version. */
  | { action: 'keepMine', target: string }

export interface RuleRow {
  target: string
  name: string
  /** In words, such as "RM 2,500" or "RM 2,000 for each child". Null for tax rates. */
  limit: string | null
  /** Nested reliefs follow the heading they are under. */
  depth: number
  /** Its limit is lower than that of the relief it is inside, so it is a restriction within that relief and not room of its own. */
  restricted: boolean
  off: boolean
  /** Changed or switched off by the person. */
  changed: boolean
  own: boolean
  conflict: boolean
}

export interface RulesView {
  year: number
  years: number[]
  reliefs: RuleRow[]
  /** Tax rates, rebates and donations. */
  others: RuleRow[]
  /** Stored changes that no longer work, so they are not used. */
  notUsed: { id: string, name: string, reason: string }[]
  /** Someone has filed this year, so their figures stay as filed. */
  filed: boolean
}

export interface RuleDetail extends RuleRow {
  year: number
  fields: RuleFields
  /** Each condition of `fields`, in words and in the same order. */
  conditionWords: string[]
  /** What is different from Relio's version, one line each. */
  differences: string[]
  /** Set when Relio changed the same rule later: from Relio's old version to its new one. */
  relioChanged: string[] | null
  /** Where the version in use comes from. */
  source: { title: string, url: string | null, quotes: string[] }
  /** Names of the reliefs inside this one. */
  inside: string[]
  /** Claims in this year, by anyone, under this relief or inside it. */
  claims: number
}

/** What a change would do. Nothing is saved. */
export interface RulePreview {
  /** Old to new, one line each. Empty when nothing would change. */
  lines: string[]
  /** Each taxpayer who has not filed this year. */
  estimates: { personId: string, name: string, beforeSen: number, afterSen: number }[]
  /** Claims that would stop counting. */
  claimsStopped: number
}

/** Changes an AI found in a text, waiting for a person. Worked out again each time against the rules in use. */
export interface RuleDraftView {
  id: string
  year: number
  title: string
  url: string | null
  addedAt: string
  /** `ownTick`: never ticked for the person, because it ends a relief or changes one that is given without a claim. */
  proposals: { target: string, name: string, action: 'change' | 'add' | 'off', lines: string[], quotes: string[], ownTick: boolean }[]
  /** What could not be used, and why. */
  refused: { name: string, reason: string }[]
  /** Drafted from a notice about a table LHDN has changed again since, so nothing in it can be used. */
  superseded: boolean
}

/** What the ticked changes of a draft would do, and what to send back with the approval so it is of this very preview. */
export type DraftPreview = RulePreview & { version: string }

