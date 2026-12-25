import type { Claimant, EducationLevel, FactKey, MaritalStatus } from '@relio/tax-rules'

/** Bump when the same input can give a different result. Filed years record it. */
export const ENGINE_VERSION = 1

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
  dependentId: string | null
}

export interface Property {
  priceSen: number | null
  agreementDate: string | null
  firstInterestYear: number | null
  /** This owner's share of the interest paid. */
  sharePercent: number
}

export interface YearInput {
  year: number
  income: { employmentSen: number, businessSen: number, otherSen: number }
  maritalStatus: MaritalStatus | null
  gender: 'female' | 'male' | null
  joint: boolean
  facts: Facts
  property: Property
  dependents: Dependent[]
  /** Other years each relief was claimed. A missing code means unknown. */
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
  /** Tax saved by what is counted now. */
  savesSen: number
  /** Further tax saved if `leftSen` were used in full. */
  couldSaveSen: number
  missing: Missing[]
  children: ReliefResult[]
}

export type ClaimStatus = 'counted' | 'needsInfo' | 'ineligible' | 'notInThisYear'

export interface Assessment {
  incomeSen: number
  donations: { claimedSen: number, allowedSen: number }
  reliefSen: number
  chargeableSen: number
  bandTaxSen: number
  rebates: { selfSen: number, spouseSen: number, zakatSen: number, levySen: number }
  taxSen: number
  reliefs: ReliefResult[]
  claims: { id: string, status: ClaimStatus, missing: Missing[] }[]
}
