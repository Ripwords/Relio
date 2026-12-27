import { expect, it } from 'vitest'
import { claimantItems } from '../app/utils/labels'
import { claimantsFor, claimHousehold, replacement, resolveClaimant, type ClaimHousehold } from '../shared/claimants'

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

it('leaves a spouse’s child out of a year the person was not married in', () => {
  const theirs = { ...child, id: 'd', shares: { p: 100 } }
  const inYear = (maritalStatus: 'single' | 'married' | 'divorced' | null) => claimHousehold({ id: 'a', spouseId: 'p', maritalStatus }, [theirs]).children.length
  expect([inYear('single'), inYear('divorced'), inYear('married'), inYear(null)]).toEqual([0, 0, 1, 1])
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

it('takes who earlier claims from the same issuer were for, only where the person has not answered and several answers are possible', () => {
  const other = { ...child, id: 'd', name: 'Mei' }
  const married: ClaimHousehold = { maritalStatus: 'married', children: [child, other] }
  expect(resolveClaimant(family, married, { claimant: null }, { claimant: 'spouse', childId: null })).toEqual({ claimant: 'spouse', childId: null, claimantProblem: null })
  expect(resolveClaimant(family, married, { claimant: null }, { claimant: 'child', childId: 'd' })).toEqual({ claimant: 'child', childId: 'd', claimantProblem: null })
  // What the person said stays.
  expect(resolveClaimant(family, married, { claimant: 'self' }, { claimant: 'spouse', childId: null })).toMatchObject({ claimant: 'self' })
  // An answer that is no longer possible is not taken: the person is asked.
  expect(resolveClaimant(family, single, { claimant: null }, { claimant: 'spouse', childId: null })).toMatchObject({ claimant: 'self' })
  expect(resolveClaimant(family, { maritalStatus: 'divorced', children: [child] }, { claimant: null }, { claimant: 'spouse', childId: null })).toMatchObject({ claimant: null })
  expect(resolveClaimant(family, married, { claimant: null }, { claimant: 'child', childId: 'gone' })).toMatchObject({ claimant: null, childId: null })
  expect(resolveClaimant(family, married, { claimant: null }, null)).toMatchObject({ claimant: null })
})
