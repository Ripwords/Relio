export const PREMIUM_KINDS = ['life', 'medical', 'criticalIllness', 'criticalIllnessPackage', 'education',
  'annuity', 'waiver', 'travel', 'accident', 'unsplit', 'other'] as const
export type PremiumKind = typeof PREMIUM_KINDS[number]
/** Whose life or health is covered, not who paid. */
export const INSURED = ['self', 'spouse', 'child', 'other'] as const
export type Insured = typeof INSURED[number]
export const PREMIUM_CODES = ['LIFE_INSURANCE', 'INSURANCE_EDU_MEDICAL', 'PRS_ANNUITY'] as const
export type FiledPremium =
  | { counts: true, code: typeof PREMIUM_CODES[number], amountSen: number, reason: string, check: string | null }
  | { counts: false, reason: string, ask: string | null }

/** From this year a child's life cover counts, and the Act says which children count. */
const CHILD_FROM = 2026
const CHILD = 'Check that the child is unmarried and is under 18, studying full time, in articles, or disabled.'
const MEDICAL = 'Check that the cover runs for 12 months or more and that you paid for it, not an employer.'
const EDUCATION = 'Check that the child is the beneficiary and that it pays out when the child is between 13 and 25.'
const PARENT = 'The life of the parent who pays must be covered as well.'

const NEVER = {
  waiver: 'LHDN does not allow waiver riders.',
  travel: 'LHDN does not allow travel cover.',
  accident: 'LHDN’s notes do not list accident cover sold on its own.',
  other: 'This is not a kind of cover that LHDN’s notes list.',
} as const

const no = (reason: string, ask: string | null = null): FiledPremium => ({ counts: false, reason, ask })

/** Which relief a premium belongs to, by what it buys and never by the name of the policy. */
export function filePremium(year: number, { kind, insured, amountSen }: { kind: PremiumKind, insured: Insured | null, amountSen: number }): FiledPremium {
  if (kind === 'waiver' || kind === 'travel' || kind === 'accident' || kind === 'other') return no(NEVER[kind])

  const coupleOnly = kind === 'annuity' || (kind === 'life' && year < CHILD_FROM)
  if (insured === 'other') return no(coupleOnly ? 'Only cover for you or your spouse counts.' : 'Only cover for you, your spouse or your child counts.')
  if (kind === 'unsplit') {
    return no('One total covers both life and medical, and they belong to different reliefs.',
      `How much was for life cover and how much for medical cover${insured ? '' : ', and who is covered'}?`)
  }
  if (!insured) return no('It does not say who is covered.', 'Who is covered: you, your spouse, your child or someone else?')
  if (insured === 'child' && coupleOnly) {
    return no(kind === 'life' ? `Life cover on a child counts only from ${CHILD_FROM}.` : 'An annuity counts only for you or your spouse.')
  }

  const child = insured === 'child' && year >= CHILD_FROM ? CHILD : null
  const checks = (...lines: (string | null)[]): string | null => lines.filter(line => line !== null).join(' ') || null
  const all = { counts: true, amountSen, reason: 'The whole premium goes towards this relief.' } as const
  switch (kind) {
    case 'life': return { ...all, code: 'LIFE_INSURANCE', check: child }
    case 'annuity': return { ...all, code: 'PRS_ANNUITY', check: null }
    case 'education': return { ...all, code: 'INSURANCE_EDU_MEDICAL', check: checks(EDUCATION, insured === 'child' ? PARENT : null, child) }
    case 'medical':
    case 'criticalIllness': return { ...all, code: 'INSURANCE_EDU_MEDICAL', check: checks(MEDICAL, child) }
    case 'criticalIllnessPackage': return {
      counts: true, code: 'INSURANCE_EDU_MEDICAL', amountSen: Math.round(amountSen * 3 / 5),
      reason: 'Critical illness sold in one price with other cover counts for 60%. The rest does not go under any relief.',
      check: checks(MEDICAL, child),
    }
  }
}
