import { describe, expect, it } from 'vitest'
import { COVERAGES, COVERAGE_NAMES, INSURED, PREMIUM_CODES, PREMIUM_KINDS, coverageOf, fileCoverage, filePremium, findRelief, ruleYears, rulesFor, type Coverage, type Insured, type PremiumKind } from '../src/index'

const L = 'LIFE_INSURANCE'
const M = 'INSURANCE_EDU_MEDICAL'
const P = 'PRS_ANNUITY'
/** Not counted, and an answer could change that. */
const ask = 'ask'
const no = 'no'

/** RM1,000 paid, by who is covered: self, spouse, child, someone else, unknown. */
const TABLE: Record<PremiumKind, [string, string, string, string, string]> = {
  life: [`${L} 1000`, `${L} 1000`, no, no, ask],
  medical: [`${M} 1000`, `${M} 1000`, `${M} 1000`, no, ask],
  criticalIllness: [`${M} 1000`, `${M} 1000`, `${M} 1000`, no, ask],
  criticalIllnessPackage: [`${M} 600`, `${M} 600`, `${M} 600`, no, ask],
  education: [`${M} 1000`, `${M} 1000`, `${M} 1000`, no, ask],
  annuity: [`${P} 1000`, `${P} 1000`, no, no, ask],
  waiver: [no, no, no, no, no],
  travel: [no, no, no, no, no],
  accident: [no, no, no, no, no],
  unsplit: [ask, ask, ask, no, ask],
  other: [no, no, no, no, no],
}
const WHO: (Insured | null)[] = [...INSURED, null]
const cases = [2023, 2024, 2025, 2026, 2027].flatMap(year => PREMIUM_KINDS.flatMap(kind => WHO.map((insured, i) => ({
  year, kind, insured, expected: kind === 'life' && insured === 'child' && year >= 2026 ? `${L} 1000` : TABLE[kind][i],
}))))

describe('which relief a premium belongs to', () => {
  it.each(cases)('$year $kind, $insured: $expected', ({ year, kind, insured, expected }) => {
    const filed = filePremium(year, { kind, insured, amountSen: 1000_00 })
    expect(filed.counts ? `${filed.code} ${filed.amountSen / 100}` : filed.ask ? ask : no).toBe(expected)
    const said = [filed.reason, filed.counts ? filed.check : filed.ask].filter(s => s !== null)
    for (const sentence of said) expect(sentence).toMatch(/^[A-Z0-9][^—–]*[.?]$/)
  })

  it('files only under reliefs that exist every year', () => {
    for (const year of ruleYears()) for (const code of PREMIUM_CODES) expect(findRelief(rulesFor(year)!, code)).not.toBeNull()
  })

  it('takes 60% of a package to the nearest sen', () => {
    const share = (amountSen: number) => filePremium(2026, { kind: 'criticalIllnessPackage', insured: 'self', amountSen })
    expect([1, 2, 3, 4, 99_99, 123_457].map(n => share(n))).toMatchObject([1, 1, 2, 2, 59_99, 74_074].map(amountSen => ({ counts: true, amountSen })))
    expect(share(100).reason).toMatch(/60%.*rest/)
  })
})

describe('what only the person can check', () => {
  const check = (year: number, kind: PremiumKind, insured: Insured) => {
    const filed = filePremium(year, { kind, insured, amountSen: 1 })
    return filed.counts ? filed.check : 'not counted'
  }
  const CHILD = /unmarried.*under 18.*full time.*articles.*disabled/

  it('has nothing to check for life cover or an annuity on the couple', () => {
    for (const who of ['self', 'spouse'] as const) expect([check(2026, 'life', who), check(2026, 'annuity', who)]).toEqual([null, null])
  })
  it.each(['medical', 'criticalIllness', 'criticalIllnessPackage'] as const)('asks how long %s runs and who paid', (kind) => {
    for (const who of ['self', 'spouse', 'child'] as const) expect(check(2025, kind, who)).toMatch(/12 months or more.*employer/)
  })
  it('asks who an education policy pays, and when', () => {
    expect(check(2025, 'education', 'self')).toMatch(/child is the beneficiary.*13.*25/)
    expect(check(2025, 'education', 'self')).not.toMatch(/parent/)
    expect(check(2025, 'education', 'child')).toMatch(/13.*25.*parent.*covered/)
  })
  it('asks about the child from 2026', () => {
    expect(check(2026, 'life', 'child')).toMatch(CHILD)
    for (const kind of ['medical', 'criticalIllness', 'criticalIllnessPackage', 'education'] as const) {
      expect(check(2025, kind, 'child')).not.toMatch(CHILD)
      expect(check(2026, kind, 'child')).toMatch(CHILD)
      expect(check(2026, kind, 'self')).not.toMatch(CHILD)
    }
  })
})

describe('what a printed coverage type is', () => {
  it.each([
    ['LIFE', 'life'], ['Life', 'life'], ['Hayat', 'life'], ['Family Takaful', 'life'], ['LIFE / DISABILITY', 'life'],
    ['DISABILITY', 'disability'], ['Total and Permanent Disability', 'disability'], ['TPD', 'disability'],
    ['LIFE / EDUCATION', 'lifeEducation'], ['Life/Education', 'lifeEducation'], ['EDUCATION & LIFE', 'lifeEducation'],
    ['EDUCATION', 'education'], ['Pendidikan', 'education'],
    ['MEDICAL', 'medical'], ['Medical / Health', 'medical'], ['Perubatan', 'medical'], ['HOSPITALISATION', 'medical'],
    ['CRITICAL ILLNESS', 'criticalIllness'], ['Critical Illness Type 1', 'criticalIllness'], ['Penyakit Kritikal', 'criticalIllness'],
    ['CRITICAL ILLNESS TYPE 2', 'criticalIllnessFull'], ['Critical Illness (Type II)', 'criticalIllnessFull'],
  ] as const)('%s is %s', (printed, coverage) => {
    expect(coverageOf(printed)).toBe(coverage)
  })

  it.each(['', '   ', 'SAVINGS', 'INVESTMENT', 'EDUCATION / MEDICAL', 'LIFE / MEDICAL', 'N/A', '—', 'MEDICAL / CRITICAL ILLNESS', null, undefined])('does not guess at %j', (printed) => {
    expect(coverageOf(printed)).toBeNull()
  })

  it('names every coverage it knows', () => {
    for (const coverage of COVERAGES) expect(COVERAGE_NAMES[coverage]).toMatch(/^[A-Z]/)
  })
})

describe('which relief a coverage type goes under', () => {
  const file = (coverage: Coverage, over: Partial<Parameters<typeof fileCoverage>[0]> = {}) => fileCoverage({ coverage, amountSen: 1000_00, hasChild: false, chosen: null, ...over })
  const filed = (...args: Parameters<typeof file>): string => {
    const f = file(...args)
    return f.counts ? `${f.code} ${f.amountSen / 100}` : f.needs ?? no
  }

  it('files life and disability in full under life insurance', () => {
    expect([filed('life'), filed('disability')]).toEqual([`${L} 1000`, `${L} 1000`])
    expect(file('life')).toMatchObject({ choices: [], check: null })
  })
  it('files medical and critical illness on its own in full under education and medical insurance', () => {
    expect([filed('medical'), filed('criticalIllnessFull')]).toEqual([`${M} 1000`, `${M} 1000`])
    expect(file('medical')).toMatchObject({ choices: [], check: expect.stringMatching(/12 months/) })
  })

  it('does not count education insurance without a child, and never moves it to another relief', () => {
    expect(file('education')).toEqual({ counts: false, needs: 'child', reason: 'Needs your child as the beneficiary.' })
    expect(file('education', { chosen: L })).toMatchObject({ counts: false, needs: 'child' })
  })
  it('files education insurance in full once there is a child', () => {
    expect(filed('education', { hasChild: true })).toBe(`${M} 1000`)
    expect(file('education', { hasChild: true })).toMatchObject({ check: expect.stringMatching(/beneficiary.*13.*25/) })
  })

  it('files life with education under life insurance, and under education only when the person says so and has a child', () => {
    expect(filed('lifeEducation')).toBe(`${L} 1000`)
    expect(file('lifeEducation')).toMatchObject({ choices: [] })
    expect(filed('lifeEducation', { hasChild: true })).toBe(`${L} 1000`)
    expect(file('lifeEducation', { hasChild: true })).toMatchObject({ by: 'default', choices: [{ code: L, amountSen: 1000_00 }, { code: M, amountSen: 1000_00 }] })
    expect(filed('lifeEducation', { hasChild: true, chosen: M })).toBe(`${M} 1000`)
    // The child is gone since: it is not moved back by a guess.
    expect(file('lifeEducation', { chosen: M })).toMatchObject({ counts: false, needs: 'child' })
  })

  it('offers critical illness with life cover as 60% medical or all of it as life, and takes what is worth more', () => {
    expect(file('criticalIllness')).toMatchObject({ counts: true, code: L, amountSen: 1000_00, by: 'worthMore', choices: [{ code: M, amountSen: 600_00 }, { code: L, amountSen: 1000_00 }] })
    // Life insurance has RM 200 left and medical RM 4,000: 60% under medical is worth more.
    expect(filed('criticalIllness', { room: { [L]: 200_00, [M]: 4000_00 } })).toBe(`${M} 600`)
    expect(filed('criticalIllness', { room: { [L]: 700_00, [M]: 100_00 } })).toBe(`${L} 1000`)
    // Nothing to choose between: the first way listed, which loses nothing if a limit is raised.
    expect(filed('criticalIllness', { room: { [L]: 0, [M]: 0 } })).toBe(`${M} 600`)
    expect(file('criticalIllness', { room: { [L]: 200_00, [M]: 4000_00 } })).toMatchObject({ reason: expect.stringMatching(/60%.*more of it counts/) })
  })
  it('follows the person’s choice for critical illness whatever is worth more', () => {
    expect(file('criticalIllness', { chosen: M })).toMatchObject({ code: M, amountSen: 600_00, by: 'chosen', reason: expect.stringMatching(/60%/) })
    expect(file('criticalIllness', { chosen: L, room: { [L]: 0, [M]: 4000_00 } })).toMatchObject({ code: L, amountSen: 1000_00, by: 'chosen' })
  })
  it('takes 60% to the nearest sen', () => {
    expect(file('criticalIllness', { chosen: M, amountSen: 123_457 })).toMatchObject({ amountSen: 74_074 })
  })

  it('says everything in whole sentences', () => {
    for (const coverage of COVERAGES) {
      for (const hasChild of [true, false]) {
        const f = file(coverage, { hasChild })
        for (const sentence of [f.reason, ...(f.counts ? [f.check, ...f.choices.map(c => c.label)] : [])]) if (sentence !== null) expect(sentence).toMatch(/^[A-Z0-9][^—–]*[.?]?$/)
      }
    }
  })
})
