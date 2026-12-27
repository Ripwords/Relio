import { expect, it } from 'vitest'
import { claimantItems } from '../app/utils/labels'
import { addChildReason, claimantsFor, claimHousehold, replacement, resolveClaimant, type ClaimHousehold } from '../shared/claimants'
import { waitingHeading } from '../app/utils/records'

const family = ['self', 'spouse', 'child'] as const
const single: ClaimHousehold = { maritalStatus: 'single', children: [] }
const child = { id: 'c', name: 'Lee', birthDate: '2020-05-01', education: null, isDisabled: false, isMarried: false, incomeExceedsRelief: false, shares: { p: 100 } }

it.each([
  ['single', [], ['Me']],
  ['married', [], ['Me', 'My spouse']],
  ['single', [child], ['Me', 'My child']],
  ['divorced', [], ['Me']],
  ['widowed', [], ['Me']],
  [null, [], ['Me', 'My spouse']],
] as const)('narrows the form choices for %s with %j', (maritalStatus, kids, labels) => {
  const { options } = claimantsFor(family, { maritalStatus, children: [...kids] })
  expect(claimantItems(options).map(o => o.label)).toEqual(labels)
})

it('keeps parent choices, defaults to self without a rule and explains impossible rules', () => {
  expect(claimantsFor(['parent', 'grandparent'], single).options).toEqual(['parent', 'grandparent'])
  expect(claimantsFor(null, single).options).toEqual(['self'])
  expect(claimantsFor(['spouse'], single)).toEqual({ options: [], reason: 'This relief is for a spouse. Check your marital status on Year.' })
  expect(claimantsFor(['child'], single)).toEqual({ options: [], reason: 'This relief is for a child. Add your child in Settings.' })
})

it('includes a spouse’s child and unassigned children, and never substitutes a different child', () => {
  const person = { id: 'a', spouseId: 'p', maritalStatus: 'married' as const }
  const household = claimHousehold(person, [child, { ...child, id: 'd', shares: {} }, { ...child, id: 'e', shares: { other: 100 } }])
  expect(household.children.map(c => c.id)).toEqual(['c', 'd'])
  expect(resolveClaimant(['child'], household, { claimant: null })).toMatchObject({ claimant: 'child', childId: null })
  expect(resolveClaimant(['child'], { ...household, children: [child] }, { claimant: 'child', childId: 'e' }))
    .toMatchObject({ childId: 'e', claimantProblem: 'This child is not in your household that year.' })
})

it('previews the answer saving would put in place of one that no longer fits', () => {
  const other = { ...child, id: 'd', name: 'Mei' }
  // The only answer left.
  expect(replacement(['self'], [], undefined, { claimant: 'spouse', childId: null })).toEqual({ claimant: 'self', child: null })
  expect(replacement(['child'], [other], undefined, { claimant: 'child', childId: 'c' })).toEqual({ claimant: 'child', child: other })
  // "My child" still fits, and the child it named is gone: the one child left takes its place.
  expect(replacement(['self', 'spouse', 'child'], [other], 'child', { claimant: 'child', childId: 'c' })).toEqual({ claimant: 'child', child: other })
  // The person has to choose, so nothing is put in for them.
  expect(replacement(['self', 'child'], [other], undefined, { claimant: 'spouse', childId: null })).toBeNull()
  expect(replacement(['self', 'spouse', 'child'], [child, other], 'child', { claimant: 'child', childId: 'x' })).toBeNull()
  // They chose something else themselves.
  expect(replacement(['self', 'spouse', 'child'], [other], 'self', { claimant: 'child', childId: 'c' })).toBeNull()
})

it('heads the claims waiting on Home by how many can be confirmed', () => {
  const ok = { code: 'LIFESTYLE', claimantProblem: null }, stuck = { code: 'CHILDCARE_NURSERY', claimantProblem: addChildReason }
  expect(waitingHeading([ok, ok, stuck], [])).toBe('Confirm 2 claims')
  expect(waitingHeading([ok, stuck], [])).toBe('Confirm 1 claim')
  expect(waitingHeading([stuck], [])).toBe('Suggested claim')
  expect(waitingHeading([stuck, stuck], [])).toBe('Suggested claims')
  // A saved answer that stopped fitting is corrected from its Edit button, so it still counts as one to deal with.
  expect(waitingHeading([{ code: 'LIFESTYLE', claimantProblem: 'You were not married that year.' }], [])).toBe('Confirm 1 claim')
})
