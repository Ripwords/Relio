import { z } from 'zod'

export const claimants = ['self', 'spouse', 'child', 'parent', 'grandparent'] as const
export const educationLevels = ['none', 'preTertiary', 'tertiaryLocal', 'tertiaryOverseas'] as const
export const maritalStatuses = ['single', 'married', 'divorced', 'widowed'] as const
export const documentKinds = [
  'officialReceipt', 'medicalCertificate', 'bankStatement', 'epfStatement', 'insuranceStatement',
  'birthDocument', 'courtOrder', 'loanAgreement',
] as const
/** Yes-or-no facts about the taxpayer's year. Unanswered is null, never false. */
export const factKeys = [
  'selfIsDisabled', 'spouseIsDisabled', 'spouseHasIncome', 'isCitizen', 'livedWithSpouseAllYear',
  'propertyIsFirstHome', 'propertyIsRentedOut',
] as const

export type Claimant = (typeof claimants)[number]
export type EducationLevel = (typeof educationLevels)[number]
export type MaritalStatus = (typeof maritalStatuses)[number]
export type DocumentKind = (typeof documentKinds)[number]
export type FactKey = (typeof factKeys)[number]

export type Predicate =
  | { op: 'all' | 'any', of: Predicate[] }
  | { op: 'fact', key: FactKey, is: boolean }
  | { op: 'maritalStatus', in: MaritalStatus[] }
  | { op: 'jointAssessment' }
  | { op: 'gender', is: 'female' | 'male' }
  | { op: 'claimant', in: Claimant[] }
  /** Age reached by 31 December. */
  | { op: 'dependentAge', min?: number, max?: number }
  /** Under this age at any time in the year, so a birthday during the year still counts. */
  | { op: 'dependentUnderAgeInYear', age: number }
  | { op: 'dependentEducation', in: EducationLevel[] }
  | { op: 'dependentFact', key: 'isDisabled' | 'isMarried' | 'incomeExceedsRelief', is: boolean }
  /** Not claimed in the previous `years - 1` years. */
  | { op: 'onceEveryYears', years: number }
  | { op: 'onceBetween', from: number, to: number }
  /** Agreement signed inside the window, and within `years` consecutive years of first interest. */
  | { op: 'housingInterest', signedFrom: string, signedTo: string, years: number }

export const predicateSchema: z.ZodType<Predicate> = z.lazy(() => z.discriminatedUnion('op', [
  z.object({ op: z.literal('all'), of: z.array(predicateSchema).min(1) }).strict(),
  z.object({ op: z.literal('any'), of: z.array(predicateSchema).min(1) }).strict(),
  z.object({ op: z.literal('fact'), key: z.enum(factKeys), is: z.boolean() }).strict(),
  z.object({ op: z.literal('maritalStatus'), in: z.array(z.enum(maritalStatuses)).min(1) }).strict(),
  z.object({ op: z.literal('jointAssessment') }).strict(),
  z.object({ op: z.literal('gender'), is: z.enum(['female', 'male']) }).strict(),
  z.object({ op: z.literal('claimant'), in: z.array(z.enum(claimants)).min(1) }).strict(),
  z.object({ op: z.literal('dependentAge'), min: z.number().int().optional(), max: z.number().int().optional() }).strict(),
  z.object({ op: z.literal('dependentUnderAgeInYear'), age: z.number().int() }).strict(),
  z.object({ op: z.literal('dependentEducation'), in: z.array(z.enum(educationLevels)).min(1) }).strict(),
  z.object({ op: z.literal('dependentFact'), key: z.enum(['isDisabled', 'isMarried', 'incomeExceedsRelief']), is: z.boolean() }).strict(),
  z.object({ op: z.literal('onceEveryYears'), years: z.number().int().min(2) }).strict(),
  z.object({ op: z.literal('onceBetween'), from: z.number().int(), to: z.number().int() }).strict(),
  z.object({ op: z.literal('housingInterest'), signedFrom: z.string().date(), signedTo: z.string().date(), years: z.number().int() }).strict(),
]))

const sen = z.number().int().nonnegative()

export const capSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('fixed'), sen }).strict(),
  z.object({ kind: z.literal('perDependent'), sen }).strict(),
  z.object({ kind: z.literal('byPropertyPrice'), tiers: z.array(z.object({ maxPriceSen: sen, sen }).strict()).min(1) }).strict(),
])
export type Cap = z.infer<typeof capSchema>

export interface ReliefRule {
  code: string
  name: string
  /** Plain-language scope shown when the relief is opened. */
  covers?: string
  cap: Cap
  /** Granted without a claim when eligible. */
  automatic?: boolean
  /** False for a heading that only groups and caps its children. */
  claimable?: boolean
  eligibility?: Predicate
  documents?: DocumentKind[]
  notes?: string
  /** Under separate assessment only one spouse may claim it. */
  oneSpouseOnly?: boolean
  /** Of the eligible reliefs in a group, each child gets only the highest priority one. */
  exclusive?: { group: string, priority: number }
  /** Amount claimed here uses the unused limits of these siblings, in order. */
  fillsInto?: string[]
  source: string
  /** Switched off by the owner, with everything inside it. It stays listed so its claims can be shown, but counts for nothing. */
  off?: boolean
  children?: ReliefRule[]
}

/** A relief on its own: without what is inside it, or whether it is switched off. */
export const reliefValueSchema = z.object({
  code: z.string().regex(/^[A-Z][A-Z0-9_]+$/),
  name: z.string().min(1),
  covers: z.string().optional(),
  cap: capSchema,
  automatic: z.boolean().optional(),
  claimable: z.boolean().optional(),
  eligibility: predicateSchema.optional(),
  documents: z.array(z.enum(documentKinds)).optional(),
  notes: z.string().optional(),
  oneSpouseOnly: z.boolean().optional(),
  exclusive: z.object({ group: z.string(), priority: z.number().int() }).strict().optional(),
  fillsInto: z.array(z.string()).optional(),
  source: z.string(),
}).strict()
export type ReliefValue = z.infer<typeof reliefValueSchema>

export const reliefSchema: z.ZodType<ReliefRule> = z.lazy(() => reliefValueSchema.extend({
  off: z.boolean().optional(),
  children: z.array(reliefSchema).optional(),
}))

export const bandsSchema = z.array(z.object({ fromSen: sen, rateBp: z.number().int().min(0).max(10_000) }).strict()).min(1)
export const donationsSchema = z.object({ capPercentOfIncome: z.number().int(), source: z.string() }).strict()
export const rebatesSchema = z.object({
  chargeableLimitSen: sen, selfSen: sen, spouseSen: sen, source: z.string(),
}).strict()

/** How the Act that turns a year's rules into law is recognised, without anyone confirming it. */
export const lawSchema = z.object({
  /** The Act's short title in English. */
  act: z.string().regex(/^Finance Act \d{4}$/),
  /**
   * Words the Act must hold, one for each figure taken from the Bill. Acts spell amounts out in English, even in the Malay text.
   * Lower case, compared without spacing, so a line break does not matter.
   */
  phrases: z.array(z.object({ about: z.string().min(1), text: z.string().regex(/^[a-z]+(?: [a-z]+)*$/) }).strict()).min(1),
}).strict()
export type LawToFind = z.infer<typeof lawSchema>

export const ruleSetSchema = z.object({
  year: z.number().int(),
  revision: z.number().int().positive(),
  /** `passed-not-law`: Parliament has passed it but the gazetted Act has not been seen. */
  status: z.enum(['law', 'passed-not-law']),
  /** Required while the year is not law. Once it ships as law, this is no longer read. */
  law: lawSchema.optional(),
  checkedOn: z.string().date(),
  /** What changed in this revision, in plain words, newest revision only. */
  changes: z.array(z.string()),
  /** The same for older revisions, for anyone who has not looked since. */
  earlier: z.array(z.object({ revision: z.number().int().positive(), changes: z.array(z.string()) }).strict()).optional(),
  /** No address when the owner typed or pasted the change. */
  sources: z.record(z.object({ title: z.string(), url: z.string().url().nullable() }).strict()),
  bands: bandsSchema,
  reliefs: z.array(reliefSchema),
  donations: donationsSchema,
  rebates: rebatesSchema,
  filing: z.object({
    BE: z.object({ due: z.string().date(), online: z.string().date().nullable() }).strict(),
    B: z.object({ due: z.string().date(), online: z.string().date().nullable() }).strict(),
  }).strict(),
}).strict().superRefine((rules, ctx) => {
  if (rules.status !== 'law' && !rules.law) ctx.addIssue({ code: 'custom', message: 'rules that are not law yet must name the Act that makes them law' })
  const seen = new Set<string>()
  const visit = (list: ReliefRule[]): void => {
    const siblings = new Set(list.map(r => r.code))
    for (const relief of list) {
      if (seen.has(relief.code)) ctx.addIssue({ code: 'custom', message: `duplicate relief ${relief.code}` })
      seen.add(relief.code)
      if (!rules.sources[relief.source]) ctx.addIssue({ code: 'custom', message: `${relief.code} cites unknown source ${relief.source}` })
      for (const target of relief.fillsInto ?? []) {
        if (!siblings.has(target)) ctx.addIssue({ code: 'custom', message: `${relief.code} fills unknown sibling ${target}` })
      }
      visit(relief.children ?? [])
    }
  }
  visit(rules.reliefs)
  rules.bands.forEach((band, i) => {
    const previous = rules.bands[i - 1]
    if (i === 0 ? band.fromSen !== 0 : band.fromSen <= (previous?.fromSen ?? 0)) {
      ctx.addIssue({ code: 'custom', message: 'bands must start at zero and rise' })
    }
  })
})
export type RuleSet = z.infer<typeof ruleSetSchema>
