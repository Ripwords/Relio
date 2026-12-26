import { factKeys } from '@relio/tax-rules'
import type { Facts } from './types'

export * from './types'
export { assess, taxByBand, taxOnBands, unmetConditions } from './assess'
export { compareHousehold, type HouseholdResult, type Spouse } from './household'
export { employmentIncome, type Job, type JobIncome } from './income'
export { ageAtYearEnd, dependsOnHistory, historyStops } from './eligibility'

export function emptyFacts(): Facts {
  return Object.fromEntries(factKeys.map(k => [k, null])) as Facts
}
