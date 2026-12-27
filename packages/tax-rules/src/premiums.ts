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

/**
 * What an insurer's statement prints as the coverage type of a line. The reading copies the words: this table decides.
 * The reliefs and their conditions are the same in every year with rules, so the table has no year.
 */
export const COVERAGES = ['life', 'disability', 'lifeEducation', 'education', 'medical', 'criticalIllness', 'criticalIllnessFull'] as const
export type Coverage = typeof COVERAGES[number]
export type CoverageCode = 'LIFE_INSURANCE' | 'INSURANCE_EDU_MEDICAL'

export const COVERAGE_NAMES: Record<Coverage, string> = {
  life: 'Life', disability: 'Disability', lifeEducation: 'Life and education', education: 'Education', medical: 'Medical',
  criticalIllness: 'Critical illness with life cover', criticalIllnessFull: 'Critical illness on its own',
}

interface Way {
  code: CoverageCode
  percent: 100 | 60
  /** A child of the person must be the beneficiary. */
  needsChild?: true
  /** Only when the person says so, never by itself. */
  onlySaid?: true
  label: string
}
const LIFE_WAY: Way = { code: 'LIFE_INSURANCE', percent: 100, label: 'All of it under life insurance.' }
const MEDICAL_WAY: Way = { code: 'INSURANCE_EDU_MEDICAL', percent: 100, label: 'All of it under education and medical insurance.' }
/** The ways a coverage type can be filed. The first is the one taken when nothing says otherwise. */
const WAYS: Record<Coverage, readonly Way[]> = {
  life: [LIFE_WAY],
  disability: [LIFE_WAY],
  lifeEducation: [LIFE_WAY, { code: 'INSURANCE_EDU_MEDICAL', percent: 100, needsChild: true, onlySaid: true, label: 'All of it under education and medical insurance, because my child is the nominee.' }],
  education: [{ ...MEDICAL_WAY, needsChild: true }],
  medical: [MEDICAL_WAY],
  criticalIllness: [{ code: 'INSURANCE_EDU_MEDICAL', percent: 60, label: '60% under education and medical insurance.' }, LIFE_WAY],
  criticalIllnessFull: [MEDICAL_WAY],
}

const WORDS: [RegExp, string][] = [
  [/\b(?:CRITICAL|DREAD(?:ED|FUL)?|KRITIKAL)\b/, 'ci'],
  [/\b(?:LIFE|HAYAT|FAMILY TAKAFUL|TAKAFUL KELUARGA)\b/, 'life'],
  [/\b(?:DISABILITY|DISABLEMENT|TPD|HILANG UPAYA)\b/, 'disability'],
  [/\b(?:EDUCATION|PENDIDIKAN)\b/, 'education'],
  [/\b(?:MEDICAL|HEALTH|HOSPITAL\w*|PERUBATAN|KESIHATAN)\b/, 'medical'],
]
const BY_WORDS: Record<string, Coverage> = {
  'life': 'life', 'disability': 'disability', 'life disability': 'life', 'life education': 'lifeEducation', 'education': 'education', 'medical': 'medical', 'ci': 'criticalIllness',
}

/** The coverage a printed type names. Null for anything this table does not know, and for two types whose reliefs differ: it never guesses. */
export function coverageOf(printed: string | null | undefined): Coverage | null {
  const text = (printed ?? '').toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim()
  const found = WORDS.flatMap(([word, name]) => word.test(text) ? [name] : [])
  // Type 2 is critical illness cover sold on its own, which counts in full.
  if (found.length === 1 && found[0] === 'ci' && /\b(?:TYPE|JENIS) (?:2|II)\b/.test(text)) return 'criticalIllnessFull'
  return BY_WORDS[found.sort((a, b) => WORDS.findIndex(w => w[1] === a) - WORDS.findIndex(w => w[1] === b)).join(' ')] ?? null
}

export interface CoverageChoice { code: CoverageCode, amountSen: number, label: string }
export type FiledCoverage =
  | {
    counts: true, code: CoverageCode, amountSen: number, reason: string, check: string | null
    /** Every way open to the person, when there is more than one. */
    choices: CoverageChoice[]
    /** `chosen`: the person said so. `worthMore`: more of it counts this way. `default`: the other way needs the person to say so. */
    by: 'only' | 'chosen' | 'worthMore' | 'default'
  }
  | { counts: false, reason: string, needs: 'child' }

const share = (amountSen: number, percent: 100 | 60): number => percent === 100 ? amountSen : Math.round(amountSen * 3 / 5)
const NAMED: Record<CoverageCode, string> = { LIFE_INSURANCE: 'life insurance', INSURANCE_EDU_MEDICAL: 'education and medical insurance' }

/**
 * Which relief a line with a known coverage type goes under.
 * `chosen`: the relief the person picked at the line. `room`: what is left under each relief's limit, to pick what is worth more.
 * A line is never moved to another relief by a guess: education insurance with no child does not count, and says what it needs.
 */
export function fileCoverage({ coverage, amountSen, hasChild, chosen, room }: {
  coverage: Coverage, amountSen: number, hasChild: boolean, chosen: CoverageCode | null, room?: Partial<Record<CoverageCode, number>>
}): FiledCoverage {
  const ways = WAYS[coverage]
  const open = ways.filter(w => !w.needsChild || hasChild)
  const said = chosen ? ways.find(w => w.code === chosen) : undefined
  const needsChild = { counts: false, needs: 'child', reason: 'Needs your child as the beneficiary.' } as const
  if (!open.length || (said && !open.includes(said))) return needsChild
  const worth = (w: Way): number => Math.min(share(amountSen, w.percent), room?.[w.code] ?? Infinity)
  const free = open.filter(w => !w.onlySaid)
  const best = free.reduce<Way | undefined>((a, b) => a && worth(a) >= worth(b) ? a : b, undefined)
  const way = said ?? best
  if (!way) return needsChild
  const by = open.length === 1 ? 'only' : said ? 'chosen' : free.length > 1 ? 'worthMore' : 'default'
  const whole = way.percent === 100
  const reason = [
    whole ? `The whole premium goes towards ${coverage === 'criticalIllness' ? NAMED[way.code] : 'this relief'}.`
      : 'Critical illness cover that comes with life cover counts for 60% under education and medical insurance. The rest does not go under any relief.',
    by === 'worthMore' ? 'Filed this way because more of it counts.' : null,
  ].filter(line => line !== null).join(' ')
  const check = way.code === 'LIFE_INSURANCE' ? null : way.needsChild ? EDUCATION : MEDICAL
  return {
    counts: true, code: way.code, amountSen: share(amountSen, way.percent), reason, check, by,
    choices: open.length > 1 ? open.map(w => ({ code: w.code, amountSen: share(amountSen, w.percent), label: w.label })) : [],
  }
}
