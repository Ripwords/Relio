import { describe, expect, it } from 'vitest'
import { z } from 'zod/v4'
import {
  applyEdits, checkProposals, claimants, conditionsIn, describeCondition, describeEdit, describeRules, documentKinds, educationLevels, factKeys, findRelief,
  flattenReliefs, maritalStatuses, offCodes, proposalSchema, proposalsSchema, readEligibility, ruleEditSchema, ruleSetSchema, ruleYears, rulesFor, valueIn, writeEligibility,
  type Predicate, type Proposal, type ReliefRule, type ReliefValue, type RuleEdit, type RuleSet,
} from '../src/index'

const get = (year: number): RuleSet => rulesFor(year)!
const rules = get(2026)
const relief = (code: string, from = rules): ReliefRule => findRelief(from, code)!
const value = (code: string, over: Partial<ReliefValue> = {}, from = rules): ReliefValue => ({ ...valueIn(from, code) as ReliefValue, ...over })
const rm = (n: number) => ({ kind: 'fixed' as const, sen: n * 100 })

let next = 0
const edit = (target: string, over: Partial<RuleEdit> = {}): RuleEdit => ({
  id: `e${next}`, year: 2026, target, action: 'change', value: null, base: valueIn(rules, target), parent: null,
  source: { title: 'Budget speech', url: 'https://example.gov.my/a', quotes: [] },
  createdAt: new Date(Date.UTC(2026, 0, 1, 0, next++)).toISOString(), ...over,
})
const raise = (n: number, over: Partial<RuleEdit> = {}): RuleEdit => edit('LIFESTYLE', { value: value('LIFESTYLE', { cap: rm(n) }), ...over })
const own = (code: string, over: Partial<ReliefValue> = {}, more: Partial<RuleEdit> = {}): RuleEdit =>
  edit(code, { action: 'add', base: null, value: { code, name: 'Musical instruments', cap: rm(500), source: '', ...over }, ...more })
const reason = (e: RuleEdit, ...others: RuleEdit[]): string | undefined => applyEdits(rules, [...others, e]).dropped.find(d => d.edit === e)?.reason

describe('no edits', () => {
  it.each(ruleYears())('leave the %i rules exactly as they are', (year) => {
    const before = JSON.stringify(get(year))
    const result = applyEdits(get(year), [])
    expect(JSON.stringify(result.rules)).toBe(before)
    expect(result).toMatchObject({ applied: [], conflicts: [], dropped: [] })
  })
  it.each(ruleYears())('and putting each %i value back as it was changes nothing but where it came from', (year) => {
    const from = get(year)
    const targets = [...flattenReliefs(from.reliefs).map(r => r.code), 'TAX_RATES', 'REBATES', 'DONATIONS']
    const result = applyEdits(from, targets.map(t => edit(t, { year, value: valueIn(from, t), base: valueIn(from, t) })))
    expect(result.dropped).toEqual([])
    expect(result.conflicts).toEqual([])
    const bare = (r: RuleSet): string => JSON.stringify({ ...r, sources: null }).replace(/"source":"[^"]*"/g, '')
    expect(bare(result.rules)).toBe(bare(from))
    for (const t of targets) expect(describeEdit(from, { target: t, action: 'change', value: valueIn(from, t), parent: null })).toEqual([])
  })
})

describe('applying edits', () => {
  it('changes a parent, keeps its children, cites the edit and leaves the input alone', () => {
    const e = raise(3000)
    const before = JSON.stringify([rules, e])
    const { rules: merged, applied, conflicts } = applyEdits(rules, [e])
    expect(relief('LIFESTYLE', merged).cap).toEqual(rm(3000))
    expect(relief('LIFESTYLE', merged).children).toEqual(relief('LIFESTYLE').children)
    expect(merged.sources[relief('LIFESTYLE', merged).source]).toEqual({ title: 'Budget speech', url: 'https://example.gov.my/a' })
    expect(applied).toEqual([e])
    expect(conflicts).toEqual([])
    expect(JSON.stringify([rules, e])).toBe(before)
    expect(ruleSetSchema.safeParse(merged).success).toBe(true)
  })
  it('uses the newest edit of a target in any order, and an older one when the newest is bad', () => {
    const [a, b] = [raise(3000), raise(4000)]
    const bad = raise(0, { value: { ...value('LIFESTYLE'), cap: { kind: 'fixed', sen: 1.5 } } })
    expect(applyEdits(rules, [b, a]).rules).toEqual(applyEdits(rules, [a, b]).rules)
    expect(applyEdits(rules, [a, b]).applied).toEqual([b])
    const result = applyEdits(rules, [bad, b, a])
    expect(relief('LIFESTYLE', result.rules).cap).toEqual(rm(4000))
    expect(result.dropped.map(d => d.edit)).toEqual([bad])
  })
  it('changes rates, rebates and donations', () => {
    const { rules: merged, dropped } = applyEdits(rules, [
      edit('TAX_RATES', { value: rules.bands.map(b => b.rateBp === 600 ? { ...b, rateBp: 500 } : b) }),
      edit('REBATES', { value: { ...rules.rebates, selfSen: 50_000 } }),
      edit('DONATIONS', { value: { ...rules.donations, capPercentOfIncome: 12 } }),
    ])
    expect(dropped).toEqual([])
    expect([merged.bands[3]?.rateBp, merged.rebates.selfSen, merged.donations.capPercentOfIncome]).toEqual([500, 50_000, 12])
  })
  it('reports a conflict when the shipped value has moved on, whatever the order of its keys', () => {
    const base = value('LIFESTYLE')
    const shuffled = Object.fromEntries(Object.entries(base).reverse()) as ReliefValue
    expect(applyEdits(rules, [raise(3000, { base: shuffled })]).conflicts).toEqual([])
    const old = raise(3000, { base: value('LIFESTYLE', { cap: rm(2000) }) })
    const result = applyEdits(rules, [old])
    expect(result.conflicts).toEqual([{ edit: old, shipped: base }])
    expect(relief('LIFESTYLE', result.rules).cap).toEqual(rm(3000))
    expect(applyEdits(rules, [raise(2500, { base: old.base })]).conflicts).toEqual([])
  })
  it('switches a relief off but keeps it, and lets a later change switch it on again', () => {
    const off = edit('EV_CHARGING', { action: 'off' })
    const { rules: merged } = applyEdits(rules, [off])
    expect(relief('EV_CHARGING', merged)).toEqual({ ...relief('EV_CHARGING'), off: true })
    expect(offCodes(merged)).toEqual(new Set(['EV_CHARGING', 'EV_CHARGER', 'FOOD_COMPOSTER', 'FOOD_GRINDER', 'HOME_CCTV']))
    const [changed, offAfter] = [raise(3000), edit('LIFESTYLE', { action: 'off' })]
    const both = applyEdits(rules, [changed, offAfter])
    expect(relief('LIFESTYLE', both.rules)).toMatchObject({ off: true, cap: rm(3000) })
    expect(both.applied).toHaveLength(2)
    expect(relief('LIFESTYLE', applyEdits(rules, [changed, offAfter, raise(3500)]).rules)).not.toHaveProperty('off')
  })
  it('adds reliefs at the top or under a heading, and changes or switches off an added one', () => {
    const [top, under] = [own('OWN_MUSIC'), own('OWN_SOLAR', {}, { parent: 'EV_CHARGING' })]
    const { rules: merged, dropped } = applyEdits(rules, [top, under])
    expect(dropped).toEqual([])
    expect(merged.reliefs.at(-1)?.code).toBe('OWN_MUSIC')
    expect(relief('EV_CHARGING', merged).children?.map(r => r.code)).toEqual([...relief('EV_CHARGING').children!.map(r => r.code), 'OWN_SOLAR'])
    const more = edit('OWN_SOLAR', { value: { ...under.value as ReliefValue, cap: rm(900) }, base: null })
    const changed = applyEdits(rules, [under, more, edit('OWN_SOLAR', { action: 'off', base: null })])
    expect(relief('EV_CHARGING', changed.rules).children?.at(-1)).toMatchObject({ code: 'OWN_SOLAR', cap: rm(900), off: true })
    expect(reason(more)).toBe('The relief this changes is no longer there.')
  })
  it('lets a built-in relief fill an added one, but nothing fill a relief that is not beside it', () => {
    const fills = (codes: string[]): RuleEdit => edit('EPF_VOLUNTARY', { value: value('EPF_VOLUNTARY', { fillsInto: codes }) })
    const beside = own('OWN_FUND', {}, { parent: 'INSURANCE_LIFE_EPF' })
    expect(applyEdits(rules, [fills(['EPF_CONTRIBUTION', 'OWN_FUND']), beside]).dropped).toEqual([])
    const why = 'It uses what is left of a relief that is not beside it.'
    expect(reason(fills(['NOWHERE']))).toBe(why)
    expect(reason(fills(['LIFESTYLE']))).toBe(why)
    expect(reason(fills(['EPF_VOLUNTARY']))).toBe(why)
    expect(reason(own('OWN_FUND', { fillsInto: ['LIFESTYLE'] }))).toBe(why)
    expect(reason(edit('SSPN', { value: value('SSPN', { fillsInto: ['LIFESTYLE'] }) }))).toBe(why)
    const early = fills(['EPF_CONTRIBUTION', 'OWN_FUND'])
    expect(applyEdits(rules, [early, own('OWN_FUND', {}, { parent: 'INSURANCE_LIFE_EPF' })]).dropped).toEqual([])
  })
  it('counts only the newest of two that switch a relief off', () => {
    const [first, second] = [edit('SSPN', { action: 'off' }), edit('SSPN', { action: 'off' })]
    expect(applyEdits(rules, [first, second]).applied).toEqual([second])
  })
  it('keeps the groups in which a child gets only one relief', () => {
    const e = edit('CHILD_TERTIARY', { value: value('CHILD_TERTIARY', { cap: { kind: 'perDependent', sen: 900_000 } }) })
    expect(relief('CHILD_TERTIARY', applyEdits(rules, [e]).rules).exclusive).toEqual({ group: 'child', priority: 3 })
  })
  it.each<[string, () => RuleEdit]>([
    ['This change is for 2025, not 2026.', () => raise(3000, { year: 2025 })],
    ['This relief is not in the 2026 rules.', () => edit('GONE', { value: value('LIFESTYLE', { code: 'GONE' }), base: null })],
    ['The code of a relief cannot change.', () => edit('LIFESTYLE', { value: value('LIFESTYLE', { code: 'LIVING' }) })],
    ['This change does not say what the new rule is.', () => edit('LIFESTYLE')],
    ['This change holds the wrong kind of rule.', () => edit('LIFESTYLE', { value: rules.bands })],
    ['Only a relief can be switched off.', () => edit('TAX_RATES', { action: 'off' })],
    ['The code of an added relief must start with OWN_.', () => own('MUSIC')],
    ['There is no such heading to put it under.', () => own('OWN_X', {}, { parent: 'NOWHERE' })],
    ['There is no such heading to put it under.', () => own('OWN_X', {}, { parent: 'SOCSO_EIS' })],
    ['A limit for each child works only for a relief that is given without a claim.', () => own('OWN_X', { cap: { kind: 'perDependent', sen: 1 } })],
    ['A relief with others inside it needs one limit, not a limit for each child.', () => edit('LIFESTYLE', { value: value('LIFESTYLE', { automatic: true, cap: { kind: 'perDependent', sen: 1 } }) })],
    ['A condition about a child works only when the relief is for a child and nobody else.', () => own('OWN_X', { eligibility: { op: 'dependentAge', max: 6 } })],
    ['One of the conditions can never be met.', () => own('OWN_X', { eligibility: { op: 'onceBetween', from: 2027, to: 2025 } })],
    ['The home prices must go up from one limit to the next.', () => own('OWN_X', { cap: { kind: 'byPropertyPrice', tiers: [{ maxPriceSen: 2, sen: 1 }, { maxPriceSen: 1, sen: 1 }] } })],
    ['The first rate must start at zero and each one after it must start higher.', () => edit('TAX_RATES', { value: [...rules.bands].reverse() })],
    ['The share of income must be between 0% and 100%.', () => edit('DONATIONS', { value: { ...rules.donations, capPercentOfIncome: 101 } })],
    ['This change is not in a form that can be read.', () => null as unknown as RuleEdit],
    ['This change is not in a form that can be read.', () => ({}) as RuleEdit],
  ])('leaves out a bad edit and keeps the good ones: %s', (why, bad) => {
    const [e, good] = [bad(), edit('SSPN', { value: value('SSPN', { cap: rm(9000) }) })]
    const result = applyEdits(rules, [e, good])
    expect(result.dropped).toEqual([{ edit: e, reason: why }])
    expect(result.applied).toEqual([good])
    expect(relief('SSPN', result.rules).cap).toEqual(rm(9000))
  })
  it('has no shipped code that an added relief could take', () => {
    for (const y of ruleYears()) for (const r of flattenReliefs(get(y).reliefs)) expect(r.code).not.toMatch(/^OWN_/)
  })
  it('accepts its own edits back from storage', () => {
    for (const e of [raise(3000), own('OWN_MUSIC'), edit('REBATES', { value: rules.rebates })]) expect(ruleEditSchema.parse(JSON.parse(JSON.stringify(e)))).toEqual(e)
  })
})

const proposal = (over: Partial<Proposal> = {}): Proposal => ({
  action: 'change', code: 'LIFESTYLE', parent: null, wording: [], limits: [], claimants: null, conditions: [],
  checkYourself: [], rates: [], rebates: [], donations: null, offQuote: null, ...over,
})
const limit = (amount: number, quote: string): Proposal['limits'][number] => ({ kind: 'fixed', homeUpTo: null, amount, quote })
const check = (p: Proposal, text: string, from = rules) => {
  const { accepted, refused, unchanged } = checkProposals(from, [p], text)
  return { edit: accepted[0], reason: refused[0]?.reason, unchanged: unchanged.length === 1 }
}
const raised = 'The lifestyle relief is increased to RM3,000 for each individual.'

describe('checking proposals', () => {
  it('turns ringgit into the units of the rules, and gives an edit that applies', () => {
    const { edit: found } = check(proposal({ limits: [limit(3000, raised)] }), `Act\n${raised.replace('relief ', 'relief\n ')}`)
    const { proposal: _, ...content } = found!
    expect(content).toEqual({ year: 2026, target: 'LIFESTYLE', action: 'change', value: value('LIFESTYLE', { cap: rm(3000) }), base: value('LIFESTYLE'), parent: null, quotes: [raised] })
    expect(applyEdits(rules, [edit('LIFESTYLE', found)]).dropped).toEqual([])
  })
  it('takes the base from the shipped rules when others are in use', () => {
    const merged = applyEdits(rules, [raise(2800)]).rules
    const [found] = checkProposals(merged, [proposal({ limits: [limit(3000, raised)] })], raised, rules).accepted
    expect(found?.base).toEqual(value('LIFESTYLE'))
  })
  it('refuses a figure outside its quote and a quote outside the text', () => {
    expect(check(proposal({ limits: [limit(3500, raised)] }), raised).reason).toBe('The figure RM 3,500 is not in the quoted words.')
    expect(check(proposal({ limits: [limit(3000, raised)] }), 'Something else').reason).toBe('The quoted words are not in the document.')
  })
  it('sets aside a proposal that changes nothing', () => {
    expect(check(proposal({ limits: [limit(2500, 'made up')] }), raised).unchanged).toBe(true)
    expect(check(proposal({ claimants: { who: ['child', 'self', 'spouse'], quote: '' } }), raised).unchanged).toBe(true)
  })
  it('refuses unknown codes, people and conditions, and says which', () => {
    expect(check(proposal({ code: 'HOLIDAYS' }), raised).reason).toBe('This relief is not in the 2026 rules.')
    const broken = (over: object): string | undefined => check({ ...proposal(), ...over } as Proposal, raised).reason
    expect(broken({ claimants: { who: ['cousin'], quote: raised } })).toBe('It names someone the rules do not know.')
    expect(broken({ conditions: [{ replaces: null, anyOf: [{ op: 'livesIn', in: ['Sabah'] }], quote: raised }] })).toBe('It has a condition the rules cannot express.')
    expect(broken({ action: 'remove' })).toBe('This proposal is not complete.')
  })
  it('needs a quote for a changed list of people', () => {
    const words = 'The relief now also covers the parents of the individual.'
    const who = { who: ['self', 'spouse', 'child', 'parent'] as const, quote: words }
    expect(check(proposal({ claimants: { ...who, who: [...who.who] } }), words).edit?.value).toMatchObject({ eligibility: { op: 'claimant', in: ['self', 'spouse', 'child', 'parent'] } })
    expect(check(proposal({ claimants: { who: ['self'], quote: 'Only the individual may claim it.' } }), words).reason).toBe('The quoted words are not in the document.')
    expect(check(proposal({ claimants: { who: [], quote: words } }), words).reason).toBe('It does not say who the relief is for.')
  })
  it('replaces, removes and adds conditions by number, and keeps the rest', () => {
    const at = (code: string): string[] => conditionsIn(relief(code))
    expect(at('BREASTFEEDING')).toEqual(['you are a woman', 'the child is 2 or under at the end of the year', 'it is claimed at most once every 2 years'])
    const words = 'The child must be aged three years or below, and it may be claimed once in every two years.'
    const older = proposal({ code: 'BREASTFEEDING', conditions: [{ replaces: 2, anyOf: [{ op: 'dependentAge', min: null, max: 3 }], quote: words }] })
    expect(check(older, words).edit?.value).toMatchObject({ eligibility: { op: 'all', of: [
      { op: 'gender', is: 'female' }, { op: 'claimant', in: ['child'] }, { op: 'dependentAge', max: 3 }, { op: 'onceEveryYears', years: 2 },
    ] } })
    const gone = check(proposal({ code: 'BREASTFEEDING', conditions: [{ replaces: 3, anyOf: [], quote: words }] }), words).edit
    expect(JSON.stringify(gone?.value)).not.toContain('onceEveryYears')
    const every = { replaces: null, anyOf: [{ op: 'onceEveryYears' as const, years: 2 }], quote: words }
    expect(check(proposal({ conditions: [every] }), words).edit?.value).toMatchObject({ eligibility: { op: 'all', of: [{ op: 'claimant' }, { op: 'onceEveryYears', years: 2 }] } })
    expect(check(proposal({ conditions: [{ ...every, anyOf: [{ op: 'onceEveryYears', years: 4 }] }] }), words).reason).toBe('The figure 4 is not in the quoted words.')
    expect(check(proposal({ conditions: [{ ...every, replaces: 9 }] }), words).reason).toBe('It changes a condition that is not there.')
    expect(check(proposal({ conditions: [{ ...every, anyOf: [] }] }), words).reason).toBe('It has an empty condition.')
  })
  it('takes a condition away only on words that are in the text', () => {
    const gone = proposal({ code: 'BREASTFEEDING', conditions: [{ replaces: 3, anyOf: [], quote: 'It may be claimed every single year.' }] })
    expect(check(gone, 'Something else').reason).toBe('The quoted words are not in the document.')
  })
  it('checks the figures of rebates, donations, new home prices and shares in wording', () => {
    const words = 'The rebate is RM500 and the limit is 12% of income. First home loan interest is limited to RM8,000 for a home of up to RM900,000.'
    const why = (p: Partial<Proposal>): string | undefined => check(proposal(p), words).reason
    expect(why({ code: 'REBATES', rebates: [{ part: 'self', amount: 600, quote: words }] })).toBe('The figure RM 600 is not in the quoted words.')
    expect(why({ code: 'DONATIONS', donations: { percent: 15, quote: words } })).toBe('The figure 15% is not in the quoted words.')
    const home = (homeUpTo: number) => why({ code: 'HOUSING_LOAN_INTEREST', limits: [{ kind: 'byPropertyPrice', homeUpTo, amount: 8000, quote: words }] })
    expect(home(900_000)).toBeUndefined()
    expect(home(950_000)).toBe('The figure RM 950,000 is not in the quoted words.')
    expect(why({ wording: [{ part: 'covers', text: 'Up to 12% of income.', quote: words }] })).toBeUndefined()
    expect(why({ wording: [{ part: 'covers', text: 'Up to 15% of income.', quote: words }] })).toBe('The new wording has a figure, 15%, that is not in the quoted words.')
  })
  it('keeps a choice between conditions, and needs a quote only for what moved', () => {
    const words = 'The incentive for composters is extended to the year of assessment 2028.'
    const longer = proposal({ code: 'FOOD_COMPOSTER', conditions: [{ replaces: 1, anyOf: [{ op: 'onceBetween', from: 2025, to: 2028 }], quote: words }] })
    expect(check(longer, words).edit?.value).toMatchObject({ eligibility: { op: 'onceBetween', from: 2025, to: 2028 } })
    const either = 'The spouse has no income or elects for joint assessment, or the couple is divorced.'
    const any = proposal({ conditions: [{ replaces: null, anyOf: [{ op: 'jointAssessment' }, { op: 'fact', key: 'spouseHasIncome', is: false }], quote: either }] })
    expect(check(any, either).edit?.value).toMatchObject({ eligibility: { op: 'all', of: [{ op: 'claimant' }, { op: 'any', of: [{ op: 'jointAssessment' }, { op: 'fact' }] }] } })
  })
  it('reads dates in English, Malay and figures', () => {
    const home = (from: string, words: string) => check(proposal({ code: 'HOUSING_LOAN_INTEREST', conditions: [
      { replaces: 4, anyOf: [{ op: 'housingInterest', signedFrom: '2025-01-01', signedTo: from, years: 3 }], quote: words },
    ] }), words)
    for (const day of ['31 December 2029', '31 Disember 2029', 'December 31, 2029', '31/12/2029', '31st December 2029']) {
      expect(home('2029-12-31', `The agreement must be signed by ${day} at the latest.`).edit, day).toBeDefined()
    }
    expect(home('2029-12-31', 'The agreement must be signed by 30 November 2029.').reason).toBe('The date 31 December 2029 is not in the quoted words.')
    expect(home('soon', 'The agreement must be signed by 30 November 2029.').reason).toBe('The rules cannot hold this change.')
  })
  it('turns what the rules cannot express into a note, once', () => {
    const words = 'The device must be bought from a seller registered with the Ministry.'
    const p = proposal({ checkYourself: [{ text: 'The seller must be registered with the Ministry', quote: words }] })
    const found = check(p, words).edit
    expect(found?.value).toMatchObject({ notes: `${relief('LIFESTYLE').notes} Check this yourself: The seller must be registered with the Ministry.` })
    expect(check(p, words, applyEdits(rules, [edit('LIFESTYLE', found)]).rules).unchanged).toBe(true)
  })
  it('checks figures in new wording too', () => {
    const words = 'The relief covers a computer of up to RM1,500 in price.'
    const covers = (text: string) => check(proposal({ wording: [{ part: 'covers', text, quote: words }] }), words)
    expect(covers('A computer of up to RM1,500.').edit?.value).toMatchObject({ covers: 'A computer of up to RM1,500.' })
    expect(covers('A computer of up to RM2,500.').reason).toBe('The new wording has a figure, RM2,500, that is not in the quoted words.')
    expect(covers('').edit?.value).not.toHaveProperty('covers')
    expect(check(proposal({ wording: [{ part: 'name', text: ' ', quote: words }] }), words).reason).toBe('A relief needs a name.')
  })
  it('changes rates, rebates, donations and home price limits', () => {
    const text = 'The rate on chargeable income exceeding RM35,000 is 5 per cent. A new rate of 32% applies to income exceeding RM3,000,000. '
      + 'The rebate is increased to RM500 for an individual. Approved donations are limited to 12% of income. First home loan interest is limited to RM8,000 for a home of up to RM500,000.'
    const rates = proposal({ code: 'TAX_RATES', rates: [{ above: 35_000, percent: 5, quote: text.split('. ')[0]! }, { above: 3_000_000, percent: 32, quote: text.split('. ')[1]! }] })
    expect(check(rates, text).edit?.value).toEqual([...rules.bands.map(b => b.fromSen === 3_500_000 ? { ...b, rateBp: 500 } : b), { fromSen: 300_000_000, rateBp: 3200 }])
    expect(check(proposal({ code: 'TAX_RATES', rates: [{ above: 4_000_000, percent: 32, quote: text.split('. ')[1]! }] }), text).reason).toBe('The figure RM 4,000,000 is not in the quoted words.')
    expect(check(proposal({ code: 'REBATES', rebates: [{ part: 'self', amount: 500, quote: text.split('. ')[2]! }] }), text).edit?.value).toEqual({ ...rules.rebates, selfSen: 50_000 })
    expect(check(proposal({ code: 'DONATIONS', donations: { percent: 12, quote: text.split('. ')[3]! } }), text).edit?.value).toEqual({ ...rules.donations, capPercentOfIncome: 12 })
    const home = proposal({ code: 'HOUSING_LOAN_INTEREST', limits: [{ kind: 'byPropertyPrice', homeUpTo: 500_000, amount: 8000, quote: text.split('. ')[4]! }] })
    expect(check(home, text).edit?.value).toMatchObject({ cap: { tiers: [{ maxPriceSen: 50_000_000, sen: 800_000 }, { maxPriceSen: 75_000_000, sen: 500_000 }] } })
    expect(check(proposal({ code: 'TAX_RATES', limits: [limit(3000, raised)] }), raised).reason).toBe('It changes something that does not belong here.')
  })
  it('refuses the same target or figure twice, a move, and a different kind of limit', () => {
    const p = proposal({ limits: [limit(3000, raised)] })
    expect(checkProposals(rules, [p, p], raised).refused[0]?.reason).toBe('Another proposal changes the same rule.')
    expect(check(proposal({ limits: [limit(3000, raised), limit(3000, raised)] }), raised).reason).toBe('It sets the same figure twice.')
    expect(check(proposal({ parent: 'EV_CHARGING' }), raised).reason).toBe('A relief cannot be moved under another one.')
    expect(check(proposal({ limits: [{ ...limit(3000, raised), kind: 'perDependent' }] }), raised).reason).toBe('The kind of limit cannot be changed from text.')
  })
  it('adds a relief with its own code, under a heading or for each child', () => {
    const words = 'A new relief of RM700 is given for musical instruments bought for a child aged 12 or below.'
    const add = proposal({
      action: 'add', code: null, limits: [limit(700, words)], wording: [{ part: 'name', text: 'Musical instruments', quote: words }],
      claimants: { who: ['child'], quote: words }, conditions: [{ replaces: null, anyOf: [{ op: 'dependentAge', min: null, max: 12 }], quote: words }],
    })
    const both = checkProposals(rules, [add, { ...add, parent: 'EV_CHARGING' }], words)
    expect(both.accepted.map(a => [a.target, a.parent])).toEqual([['OWN_MUSICAL_INSTRUMENTS', null], ['OWN_MUSICAL_INSTRUMENTS_2', 'EV_CHARGING']])
    expect(both.accepted[0]).toMatchObject({ base: null, action: 'add', quotes: [words], value: { cap: rm(700), eligibility: { op: 'all', of: [{ op: 'claimant', in: ['child'] }, { op: 'dependentAge', max: 12 }] } } })
    expect(applyEdits(rules, both.accepted.map(a => edit(a.target, a))).dropped).toEqual([])
    const each = check({ ...add, claimants: null, conditions: [], limits: [{ ...limit(700, words), kind: 'perDependent' }] }, words).edit
    expect(each?.value).toMatchObject({ automatic: true, cap: { kind: 'perDependent', sen: 70_000 }, eligibility: { op: 'claimant', in: ['child'] } })
    expect(check({ ...add, limits: [] }, words).reason).toBe('A new relief needs one limit.')
    expect(check({ ...add, wording: [] }, words).reason).toBe('A relief needs a name.')
    expect(check({ ...add, wording: [{ part: 'name', text: 'Lifestyle', quote: words }] }, words).reason).toBe('There is already a relief with this name.')
    expect(check({ ...add, parent: 'NOWHERE' }, words).reason).toBe('There is no such heading to put it under.')
  })
  it('switches a relief off only on the word of the text, and changes nothing that is off', () => {
    const words = 'The relief for lifestyle purchases is abolished.'
    const off = proposal({ action: 'off', offQuote: words })
    expect(check(off, words).edit).toMatchObject({ action: 'off', value: null, base: value('LIFESTYLE'), quotes: [words] })
    expect(check({ ...off, offQuote: null }, words).reason).toBe('It does not quote the words that end this relief.')
    const merged = applyEdits(rules, [edit('LIFESTYLE', { action: 'off' })]).rules
    expect(check(off, words, merged).unchanged).toBe(true)
    expect(check(proposal({ limits: [limit(3000, raised)] }), raised, merged).reason).toBe('This relief is switched off. Switch it on first.')
  })
  it('has a shape every AI service takes: closed objects, nothing optional, few unions', () => {
    const json = JSON.stringify(z.toJSONSchema(proposalsSchema))
    expect(json).not.toMatch(/"(oneOf|\$ref|\$defs|minimum|maximum|exclusiveMinimum|minItems|maxItems|pattern|format|propertyNames)"/)
    let unions = 0
    const walk = (node: unknown): void => {
      if (Array.isArray(node)) return node.forEach(walk)
      if (typeof node !== 'object' || node === null) return
      if ('anyOf' in node) unions++
      if ('properties' in node && 'required' in node) {
        expect(node.required).toEqual(Object.keys(node.properties as object))
        expect('additionalProperties' in node && node.additionalProperties).toBe(false)
      }
      Object.values(node).forEach(walk)
    }
    walk(JSON.parse(json))
    // Claude models up to 5.5 take at most 16.
    expect(unions).toBeLessThanOrEqual(16)
    expect(proposalSchema.safeParse(proposal()).success).toBe(true)
  })
})

describe('a quoted figure must be about the relief it changes', () => {
  const y25 = get(2025)
  const NOT_ABOUT = 'The quoted words do not show that this is about this relief.'
  const self = (amount: number, quote: string, text = quote) => check(proposal({ code: 'SELF_AND_DEPENDENTS', limits: [limit(amount, quote)] }), text, y25)
  const childcare = 'Child care fees to a registered child care centre / kindergarten for a child aged 6 years and below: 3,000 (Restricted)'
  const selfRow = 'Individual and dependent relatives: 9,000'

  it('refuses the figure of another relief, however real the quote', () => {
    expect(self(3000, childcare).reason).toBe(NOT_ABOUT)
    expect(self(3000, 'Child care fees are RM3,000').reason).toBe(NOT_ABOUT)
  })
  it('takes a row that names the relief beside the amount it has now', () => {
    expect(self(10000, 'Individual and dependent relatives: from 9,000 to 10,000').edit?.value).toMatchObject({ cap: rm(10000) })
    const care = proposal({ code: 'CHILDCARE', limits: [limit(2500, `${childcare.replace('3,000', 'from 3,000')} to 2,500 (Restricted)`)] })
    expect(check(care, care.limits[0]!.quote, y25).edit?.value).toMatchObject({ cap: rm(2500) })
  })
  it('wants them in the same row, not anywhere in the quote', () => {
    const table = `${selfRow}\n${childcare}`
    expect(self(3000, `${selfRow} ${childcare}`, table).reason).toBe(NOT_ABOUT)
    // The amount now and the new figure in one row, but that row never names the relief.
    expect(self(10000, 'The limit is raised from 9,000 to 10,000 next year').reason).toBe(NOT_ABOUT)
  })
  it('takes the whole name alone, unless another relief is named beside it', () => {
    expect(self(10000, 'Relief for yourself and dependent relatives is RM10,000.').edit?.value).toMatchObject({ cap: rm(10000) })
    expect(self(10000, 'Relief for yourself, dependent relatives and breastfeeding equipment is RM10,000.').reason).toBe(NOT_ABOUT)
    expect(self(10000, 'Self relief is RM10,000.').reason).toBe(NOT_ABOUT)
  })
  it('keeps two reliefs with the same amount apart', () => {
    const row = 'Disabled child: from 8,000 to 9,000'
    const child = (code: string) => check(proposal({ code, limits: [{ ...limit(9000, row), kind: 'perDependent' }] }), row, y25)
    expect(child('CHILD_TERTIARY').reason).toBe(NOT_ABOUT)
    expect(child('CHILD_DISABLED').edit?.value).toMatchObject({ cap: { kind: 'perDependent', sen: 900_000 } })
  })
  it('refuses the figure a change starts from', () => {
    const before = 'The figure RM 8,000 is given by the quoted words as the one before the change, not after it.'
    expect(self(8000, 'Individual and dependent relatives: from 8,000 to 9,000').reason).toBe(before)
    expect(self(8000, 'Individual and dependent relatives: from 8,000 (Restricted) to 9,000 (Restricted)').reason).toBe(before)
    expect(self(8000, 'Pelepasan individu dan saudara tanggungan: daripada RM8,000 kepada RM9,000').reason).toBe(before)
  })
  it('refuses words that start from another figure than the relief has now', () => {
    expect(self(10000, 'Relief for yourself and dependent relatives: from 8,000 to 10,000').reason).toBe('The quoted words change a figure of RM 8,000, which is not what this relief has now.')
    // A smaller limit inside the row is not the amount that changes.
    const row = 'Expenses for parents and grandparents: 1. Medical treatment, dental treatment and carer expenses 2. Complete medical examination (Restricted to 1,000): from 8,000 (Restricted) to 8,500 (Restricted)'
    expect(check(proposal({ code: 'MEDICAL_DENTAL', limits: [limit(8500, row)] }), row, y25).reason).toBe('The quoted words change a figure of RM 8,000, which is not what this relief has now.')
    expect(check(proposal({ code: 'PARENTS_MEDICAL', limits: [limit(8500, row)] }), row, y25).edit?.value).toMatchObject({ cap: rm(8500) })
  })
  it('gives a row to the relief it fits best when two have the same amount', () => {
    const row = 'Disabled husband / wife: from 6,000 to 6,500'
    const at = (code: string) => check(proposal({ code, limits: [limit(6500, row)] }), row, y25)
    expect(at('DISABLED_EQUIPMENT').reason).toBe(NOT_ABOUT)
    expect(at('DISABLED_SPOUSE').edit?.value).toMatchObject({ cap: rm(6500) })
  })
  it('refuses a year read as ringgit, and one group of a spaced figure read as the whole', () => {
    expect(self(2025, 'Yourself and dependent relatives, for year of assessment 2025').reason).toBe('The figure RM 2,025 is not in the quoted words.')
    expect(self(3, 'Yourself and dependent relatives: RM3 000').reason).toBe('The figure RM 3 is not in the quoted words.')
    expect(self(3000, 'Yourself and dependent relatives: RM3 000').edit?.value).toMatchObject({ cap: rm(3000) })
    expect(self(2345, 'Yourself and dependent relatives: RM3,000').reason).toBe('The figure RM 2,345 is not in the quoted words.')
  })
  it('never switches a relief off on words about another', () => {
    const off = (code: string, words: string) => check(proposal({ action: 'off', code, offQuote: words }), words, y25)
    expect(off('SELF_AND_DEPENDENTS', childcare).reason).toBe(NOT_ABOUT)
    expect(off('SELF_AND_DEPENDENTS', 'The relief for lifestyle purchases is abolished.').reason).toBe(NOT_ABOUT)
    expect(off('CHILDCARE', childcare).edit).toMatchObject({ action: 'off' })
  })
  it('checks each home price limit the same way', () => {
    const home = (words: string) => check(proposal({ code: 'HOUSING_LOAN_INTEREST', limits: [{ kind: 'byPropertyPrice', homeUpTo: 500_000, amount: 8000, quote: words }] }), words, y25)
    expect(home('The limit is RM8,000 for a home of up to RM500,000.').reason).toBe(NOT_ABOUT)
    expect(home('Housing loan interest for a home of up to RM500,000: from RM7,000 to RM8,000.').edit).toBeDefined()
  })
})

describe('describing', () => {
  const every: Predicate[] = [
    ...factKeys.flatMap(key => [true, false].map((is): Predicate => ({ op: 'fact', key, is }))),
    ...(['isDisabled', 'isMarried', 'incomeExceedsRelief'] as const).flatMap(key => [true, false].map((is): Predicate => ({ op: 'dependentFact', key, is }))),
    { op: 'maritalStatus', in: [...maritalStatuses] }, { op: 'claimant', in: [...claimants] }, { op: 'dependentEducation', in: [...educationLevels] },
    { op: 'gender', is: 'male' }, { op: 'jointAssessment' },
    { op: 'dependentAge', min: 3, max: 6 }, { op: 'dependentAge', min: 18 }, { op: 'dependentAge' },
  ]
  it('has words for every condition in every year', () => {
    const shipped = ruleYears().flatMap(y => flattenReliefs(get(y).reliefs)).flatMap(r => r.eligibility ?? [])
    for (const p of [...shipped, ...every]) {
      const words = describeCondition(p)
      expect(words.length, JSON.stringify(p)).toBeGreaterThan(5)
      expect(words).not.toMatch(/undefined|null|—|_|[a-z][A-Z]/)
    }
  })
  it('reads as a sentence', () => {
    expect(describeCondition(relief('SPOUSE').eligibility!)).toBe('you are married, and either your spouse has no income or you and your spouse choose joint assessment')
    expect(describeCondition(relief('MEDICAL_LEARNDIS').eligibility!)).toBe('it is for your child, and the child is 18 or under at the end of the year')
    expect(describeCondition({ op: 'claimant', in: ['self', 'spouse', 'child'] })).toBe('it is for you, your spouse or your child')
  })
  it('says old to new for each kind of change', () => {
    const e = edit('BREASTFEEDING', { value: value('BREASTFEEDING', {
      cap: rm(1500), covers: 'Pumps.', eligibility: { op: 'all', of: [{ op: 'claimant', in: ['child', 'self'] }, { op: 'onceEveryYears', years: 2 }, { op: 'gender', is: 'female' }] },
      documents: [...documentKinds.slice(0, 2)], oneSpouseOnly: true,
    }) })
    expect(describeEdit(rules, e)).toEqual([
      'Limit: from RM 1,000 to RM 1,500.',
      'Covers: now “Pumps.”',
      'Who it is for: from your child to you or your child.',
      'No longer a condition: the child is 2 or under at the end of the year.',
      'Papers to keep: from official receipt to official receipt and doctor’s certificate or letter.',
      'Only one of you and your spouse may claim it: from no to yes.',
    ])
    expect(describeEdit(rules, edit('TAX_RATES', { value: [{ fromSen: 0, rateBp: 100 }, ...rules.bands.slice(2), { fromSen: 300_000_000, rateBp: 3200 }] }))).toEqual([
      'Rate on income above RM 0: from 0% to 1%.', 'Rate on income above RM 5,000: 1% no longer applies.', 'Rate on income above RM 3,000,000: now 32%.',
    ])
    expect(describeEdit(rules, edit('REBATES', { value: { ...rules.rebates, spouseSen: 50_000 } }))).toEqual(['Rebate for a spouse: from RM 400 to RM 500.'])
    expect(describeEdit(rules, edit('DONATIONS', { value: { ...rules.donations, capPercentOfIncome: 12 } }))).toEqual(['Limit as a share of income: from 10% to 12%.'])
  })
  it('describes an added relief and one switched off', () => {
    expect(describeEdit(rules, own('OWN_MUSIC', {}, { parent: 'EV_CHARGING' }))).toEqual(['New relief: Musical instruments, under EV charging and home equipment.', 'Limit: now RM 500.'])
    expect(describeEdit(rules, edit('CHILDCARE', { action: 'off' }))).toEqual([
      'Childcare and kindergarten is switched off. Its claims stay but count for nothing.',
      'This also switches off what is inside it: Nursery or kindergarten, to age 6 and Day-care or transit centre, to age 12.',
    ])
  })
})

describe('who and when, as a person edits them', () => {
  const all = ruleYears().flatMap(year => flattenReliefs(get(year).reliefs))
  it('come back as the very same tree when nothing changed', () => {
    for (const r of all) expect(writeEligibility(r.eligibility, readEligibility(r.eligibility))).toBe(r.eligibility)
  })
  it('are in the order of their words', () => {
    for (const r of all) {
      expect(readEligibility(r.eligibility).conditions.map(of => describeCondition({ op: 'any', of }))).toEqual(conditionsIn(r))
    }
  })
  it('change only what is changed', () => {
    const old: Predicate = { op: 'all', of: [{ op: 'claimant', in: ['self', 'child'] }, { op: 'gender', is: 'female' }] }
    const read = readEligibility(old)
    expect(writeEligibility(old, { ...read, claimants: ['child', 'self'] })).toBe(old)
    expect(writeEligibility(old, { ...read, claimants: ['spouse', 'self'] })).toEqual({ op: 'all', of: [{ op: 'claimant', in: ['self', 'spouse'] }, { op: 'gender', is: 'female' }] })
    expect(writeEligibility(old, { claimants: null, conditions: [] })).toBeUndefined()
    expect(writeEligibility(undefined, { claimants: null, conditions: [[{ op: 'gender', is: 'male' }], [{ op: 'gender', is: 'male' }]] })).toEqual({ op: 'gender', is: 'male' })
  })
})

describe('describeRules', () => {
  it('lists every code, with condition numbers a proposal can name', () => {
    const lines = describeRules(rules).split('\n')
    expect(lines).toHaveLength(flattenReliefs(rules.reliefs).length + 3)
    for (const relief of flattenReliefs(rules.reliefs)) {
      const line = lines.find(l => l.startsWith(`- ${relief.code}: ${relief.name}`)) ?? ''
      conditionsIn(relief).forEach((words, i) => expect(line).toContain(`condition ${i + 1}: ${words}`))
    }
    expect(lines.at(-3)).toMatch(/^- TAX_RATES: 0% above RM 0, /)
  })
})
