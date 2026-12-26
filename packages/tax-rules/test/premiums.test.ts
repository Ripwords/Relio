import { describe, expect, it } from 'vitest'
import { INSURED, PREMIUM_CODES, PREMIUM_KINDS, filePremium, findRelief, ruleYears, rulesFor, type Insured, type PremiumKind } from '../src/index'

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
