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

/** A suggested claim that can be confirmed, at once or after an answer. One with nobody it could be for cannot, unless its relief is switched off, which is said instead. */
export const canConfirm = (claim: { code: string, claimantProblem?: string | null }, off: readonly string[]): boolean =>
  off.includes(claim.code) || !blockedClaimant(claim.claimantProblem)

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

/**
 * Fill blanks only. A previous answer remains visible until the person explicitly corrects it.
 * `usual`: who this person's earlier claims from the same issuer under this relief were for. It fills a blank that has several
 * possible answers, while it is still one of them.
 */
export function resolveClaimant(
  rule: readonly Claimant[] | null, household: ClaimHousehold, saved: { claimant: Claimant | null, childId?: string | null },
  usual?: { claimant: Claimant, childId: string | null } | null,
) {
  const { options, reason } = claimantsFor(rule, household)
  const only = options.length === 1 ? options[0] ?? null : null
  const fits = usual && options.includes(usual.claimant) && (usual.claimant !== 'child' || household.children.some(c => c.id === usual.childId))
  const taken = saved.claimant === null && !only && fits ? usual : null
  const claimant = saved.claimant ?? only ?? taken?.claimant ?? null
  const childId = saved.childId ?? (claimant !== 'child' ? null : household.children.length === 1 ? household.children[0]?.id ?? null : taken?.childId ?? null)
  const missingChild = claimant === 'child' && childId && !household.children.some(c => c.id === childId)
  let claimantProblem: string | null = reason
  if (!reason && claimant && (missingChild || !options.includes(claimant))) {
    if (missingChild || (claimant === 'child' && rule?.includes('child'))) claimantProblem = 'This child is not in your household that year.'
    else if (claimant === 'spouse' && rule?.includes('spouse')) claimantProblem = 'You were not married that year.'
    else claimantProblem = 'This relief does not cover the saved answer.'
  }
  return { claimant, childId, claimantProblem }
}

/**
 * What saving puts in place of a saved answer that no longer fits, to show before it is saved. Null when the person
 * has to choose, or chose something else themselves.
 */
export function replacement<Child extends { id: string }>(
  options: readonly Claimant[], children: readonly Child[], picked: Claimant | undefined, saved: { claimant: Claimant | null, childId?: string | null },
): { claimant: Claimant, child: Child | null } | null {
  const claimant = options.length === 1 ? options[0] : picked
  if (!claimant) return null
  if (claimant === 'child') {
    const [only] = children
    return only && children.length === 1 && only.id !== saved.childId ? { claimant, child: only } : null
  }
  return options.length === 1 && claimant !== saved.claimant ? { claimant, child: null } : null
}
