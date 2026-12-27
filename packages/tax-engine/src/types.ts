import type { Claimant, EducationLevel, FactKey, MaritalStatus } from '@relio/tax-rules'

/** Bump when the same input can give a different result. Filed years record it. */
export const ENGINE_VERSION = 3

/** Null means nobody has answered yet. */
export type Facts = Record<FactKey, boolean | null>

export interface Dependent {
  id: string
  birthDate: string | null
  education: EducationLevel | null
  isDisabled: boolean | null
  isMarried: boolean | null
  incomeExceedsRelief: boolean | null
  /** Share of this child's relief this taxpayer claims. */
  sharePercent: number
}

export interface Claim {
  id: string
  code: string
  amountSen: number
  claimant: Claimant | null
  /** The household cannot supply this claimant, even for a rule without a dependent test. */
  claimantUnavailable?: true
  dependentId: string | null
}

export interface Property {
  priceSen: number | null
  agreementDate: string | null
  firstInterestYear: number | null
  /** This owner's share of the interest paid. */
  sharePercent: number
}

/** What comes off income before any relief. */
export interface BeforeReliefs {
  /** Before any loss. */
  incomeSen: number
  /** Business loss taken off this year's income, never more than it. */
  lossSen: number
  donations: { claimedSen: number, allowedSen: number }
}

export interface YearInput {
  year: number
  income: { employmentSen: number, businessSen: number, otherSen: number }
  /** This year's losses from businesses. They come off any income of the same year. Left out when there are none. */
  businessLossSen?: number
  /** On a joint return only. Losses and donations count against the income of the spouse who made them. */
  beforeReliefs?: BeforeReliefs
  maritalStatus: MaritalStatus | null
  gender: 'female' | 'male' | null
  joint: boolean
  facts: Facts
  property: Property
  dependents: Dependent[]
  /** Years each relief was claimed. Only years before `year` count. A missing code means unknown. */
  history: Record<string, number[]>
  /** Confirmed claims only. */
  claims: Claim[]
}

export interface Missing {
  key: FactKey | 'maritalStatus' | 'gender' | 'claimant' | 'dependent' | 'birthDate' | 'education'
    | 'isDisabled' | 'isMarried' | 'incomeExceedsRelief' | 'history' | 'propertyPrice'
    | 'agreementDate' | 'firstInterestYear'
  dependentId?: string
  code?: string
}

export type ReliefStatus = 'eligible' | 'needsInfo' | 'notEligible'

export interface ReliefResult {
  code: string
  name: string
  automatic: boolean
  status: ReliefStatus
  /** Null while the limit depends on something unanswered. */
  capSen: number | null
  claimedSen: number
  allowedSen: number
  /** What could still be added, inside every limit above it. */
  leftSen: number
  /** Tax added if this relief were left out and everything else worked out again. */
  savesSen: number
  /** Further tax saved if `leftSen` were used in full, including any rebate it brings. */
  couldSaveSen: number
  missing: Missing[]
  children: ReliefResult[]
}

export type ClaimStatus = 'counted' | 'needsInfo' | 'ineligible' | 'notInThisYear'

/** One band of the tax rates, as far as someone's chargeable income reaches into it. */
export interface BandTax {
  fromSen: number
  /** Where the next band starts. Null for the last band, which has no top. */
  toSen: number | null
  rateBp: number
  /** The chargeable income that falls in this band. */
  amountSen: number
  taxSen: number
}

export interface Assessment {
  /** Before any loss. */
  incomeSen: number
  /** Business loss taken off this year's income, never more than it. */
  lossSen: number
  donations: { claimedSen: number, allowedSen: number }
  reliefSen: number
  chargeableSen: number
  bandTaxSen: number
  rebates: { selfSen: number, spouseSen: number, zakatSen: number, levySen: number }
  taxSen: number
  reliefs: ReliefResult[]
  claims: { id: string, status: ClaimStatus, missing: Missing[] }[]
}
