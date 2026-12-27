import type { Claimant, MaritalStatus } from '@relio/tax-rules'
import type { ChildInYear } from '../server/services/people'

/** The share is for automatic child relief. Either parent can have paid a bill, even if neither takes that relief. */
export function claimHousehold(person: { id: string, spouseId: string | null, maritalStatus: MaritalStatus | null }, children: ChildInYear[]) {
  return {
    maritalStatus: person.maritalStatus,
    children: children.filter(({ shares }) => {
      const claimedBy = Object.keys(shares).filter(id => (shares[id] ?? 0) > 0)
      return !claimedBy.length || claimedBy.some(id => id === person.id || id === person.spouseId)
    }),
  }
}

export type ClaimHousehold = ReturnType<typeof claimHousehold>

export const addChildReason = 'This relief is for a child. Add your child in Settings.'
export const spouseReason = 'This relief is for a spouse. Check your marital status on Year.'
export const familyReason = 'This relief is for a spouse or child. Check Year or add your child in Settings.'

export function blockedClaimant(problem: string | null | undefined): boolean {
  return problem === addChildReason || problem === spouseReason || problem === familyReason
}

/** An unanswered marital status is still possible. The assessment asks for it if the expense was for a spouse. */
export function claimantsFor(rule: readonly Claimant[] | null, { maritalStatus, children }: ClaimHousehold) {
  const allowed: readonly Claimant[] = rule ?? ['self']
  const options = allowed.filter(who => {
    if (who === 'spouse') return maritalStatus === null || maritalStatus === 'married'
    if (who === 'child') return children.length > 0
    return true
  })
  const reason = options.length ? null : !allowed.includes('child') ? spouseReason : allowed.includes('spouse') ? familyReason : addChildReason
  return { options, reason }
}

/** Fill blanks only. A previous answer remains visible until the person explicitly corrects it. */
export function resolveClaimant(rule: readonly Claimant[] | null, household: ClaimHousehold, saved: { claimant: Claimant | null, childId?: string | null }) {
  const { options, reason } = claimantsFor(rule, household)
  const claimant = saved.claimant ?? (options.length === 1 ? options[0] ?? null : null)
  const childId = saved.childId ?? (claimant === 'child' && household.children.length === 1 ? household.children[0]?.id ?? null : null)
  const missingChild = claimant === 'child' && childId && !household.children.some(c => c.id === childId)
  let claimantProblem: string | null = reason
  if (!reason && claimant && (missingChild || !options.includes(claimant))) {
    if (missingChild || (claimant === 'child' && rule?.includes('child'))) claimantProblem = 'This child is not in your household that year.'
    else if (claimant === 'spouse' && rule?.includes('spouse')) claimantProblem = 'You were not married that year.'
    else claimantProblem = 'This relief does not cover the saved answer.'
  }
  return { claimant, childId, claimantProblem }
}
