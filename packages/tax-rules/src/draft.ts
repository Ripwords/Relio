import { z } from 'zod'
import { ruleSetSchema, type ReliefRule, type RuleSet } from './schema'

/** One figure an official document changes. Ringgit or per cent, as printed, never sen. */
export const figureChangeSchema = z.object({
  code: z.string(),
  field: z.string(),
  old: z.number(),
  new: z.number(),
  quote: z.string(),
}).strict()
export type FigureChange = z.infer<typeof figureChangeSchema>
export const rejectedChangeSchema = figureChangeSchema.extend({ reason: z.string() }).strict()
export type RejectedChange = z.infer<typeof rejectedChangeSchema>

/** The file the app hands over and `rules:apply` reads. */
export const draftFileSchema = z.object({
  format: z.literal('relio-rule-draft'),
  version: z.literal(1),
  year: z.number().int(),
  approvedAt: z.string().datetime(),
  document: z.object({ name: z.string(), sha256: z.string().regex(/^[0-9a-f]{64}$/), text: z.string() }).strict(),
  changes: z.array(figureChangeSchema).min(1),
}).strict()
export type DraftFile = z.infer<typeof draftFileSchema>

export interface Figure {
  code: string
  field: string
  name: string
  label: string
  unit: 'rm' | 'percent'
  value: number
  set: (value: number) => void
}

const amount = (n: number): string => n.toLocaleString('en-MY', { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 })
export const showFigure = (unit: Figure['unit'], value: number): string => unit === 'rm' ? `RM ${amount(value)}` : `${value}%`
const toSen = (rm: number): number => Number((rm * 100).toFixed(6))

/** Every figure a draft may change. Wording, eligibility, dates and new reliefs need a person to edit the file. */
export function figuresIn(rules: RuleSet): Figure[] {
  const ofRelief = (r: ReliefRule): Figure[] => {
    const { cap } = r
    const own: Figure[] = cap.kind === 'byPropertyPrice'
      ? cap.tiers.map(tier => ({
          code: r.code, field: `limitUpTo${tier.maxPriceSen / 100}`, name: r.name, unit: 'rm',
          label: `limit for a home up to ${showFigure('rm', tier.maxPriceSen / 100)}`,
          value: tier.sen / 100, set: (v) => { tier.sen = toSen(v) },
        }))
      : [{
          code: r.code, field: 'limit', name: r.name, unit: 'rm', label: cap.kind === 'perDependent' ? 'limit for each child' : 'limit',
          value: cap.sen / 100, set: (v) => { cap.sen = toSen(v) },
        }]
    return [...own, ...(r.children ?? []).flatMap(ofRelief)]
  }
  const { rebates, donations } = rules
  const rebate = (field: string, label: string, key: 'selfSen' | 'spouseSen' | 'chargeableLimitSen'): Figure => ({
    code: 'REBATES', field, name: 'Tax rebates', unit: 'rm', label, value: rebates[key] / 100, set: (v) => { rebates[key] = toSen(v) },
  })
  return [
    ...rules.reliefs.flatMap(ofRelief),
    ...rules.bands.map((band): Figure => ({
      code: 'TAX_RATES', field: `above${band.fromSen / 100}`, name: 'Tax rates', unit: 'percent',
      label: `rate on income above ${showFigure('rm', band.fromSen / 100)}`,
      value: band.rateBp / 100, set: (v) => { band.rateBp = toSen(v) },
    })),
    rebate('self', 'rebate for yourself', 'selfSen'),
    rebate('spouse', 'rebate for a spouse', 'spouseSen'),
    rebate('incomeLimit', 'highest chargeable income for the rebates', 'chargeableLimitSen'),
    {
      code: 'DONATIONS', field: 'share', name: 'Approved donations', unit: 'percent', label: 'limit as a share of income',
      value: donations.capPercentOfIncome, set: (v) => { donations.capPercentOfIncome = v },
    },
  ]
}

const figureFor = (figures: Figure[], change: Pick<FigureChange, 'code' | 'field'>): Figure | undefined =>
  figures.find(f => f.code === change.code && f.field === change.field)

/** Returns new rules. Throws when a figure is unknown or the result is not a valid rule file. */
export function applyChanges(rules: RuleSet, changes: Pick<FigureChange, 'code' | 'field' | 'new'>[]): RuleSet {
  const copy = structuredClone(rules)
  const figures = figuresIn(copy)
  for (const change of changes) {
    const figure = figureFor(figures, change)
    if (!figure) throw new Error(`unknown figure ${change.code} ${change.field}`)
    figure.set(change.new)
  }
  // Checked but returned as it was, because parsing puts the keys in another order.
  ruleSetSchema.parse(copy)
  return copy
}

/** Line breaks, curly quotes and dash styles differ between a PDF and what is copied from it. */
const plain = (text: string): string => text.normalize('NFKC').replace(/\u00AD/g, '')
  .replace(/[‘’‛]/g, '\'').replace(/[“”‟]/g, '"').replace(/[‐-―−]/g, '-').replace(/\s+/g, ' ').trim()

const NUMBER = /(?:(RM)\s*|(?<![\w.,]))(\d{1,3}(?:,\d{3})+|\d+)(\.\d+)?(?!\d|,\d{3}|\.\d)(?:\s*(million|juta)\b)?(?:\s*(%|per\s?cent\b|peratus\b))?/gi

function hasFigure(quote: string, value: number, unit: Figure['unit']): boolean {
  for (const [, rm, whole = '', decimals = '', million, percent] of quote.matchAll(NUMBER)) {
    if (unit === 'rm' ? percent : rm || million) continue
    if (Number((Number(whole.replaceAll(',', '') + decimals) * (million ? 1_000_000 : 1)).toFixed(2)) === value) return true
  }
  return false
}

const MIN_LETTERS = 12
const MAX_QUOTE = 600

function problemWith(rules: RuleSet, figures: Figure[], change: FigureChange, document: string): string | null {
  if (!figures.some(f => f.code === change.code)) return `This relief is not in the ${rules.year} rules.`
  const figure = figureFor(figures, change)
  if (!figure) return 'This detail cannot be changed from a draft.'
  if (change.old !== figure.value) return `The current figure is ${showFigure(figure.unit, figure.value)}, not ${showFigure(figure.unit, change.old)}.`
  if (change.new === figure.value) return 'This is already the figure in the rules.'
  const quote = plain(change.quote)
  if ((quote.match(/\p{L}/gu) ?? []).length < MIN_LETTERS) return 'The quoted words are too short to show what the figure is for.'
  if (quote.length > MAX_QUOTE) return 'The quoted words are too long to check.'
  if (!document.includes(quote)) return 'The quoted words are not in the document.'
  if (!hasFigure(quote, change.new, figure.unit)) return 'The new figure is not in the quoted words.'
  try { applyChanges(rules, [change]) }
  catch { return 'The rules cannot hold this figure.' }
  return null
}

/** Decides without trusting whoever drafted the changes. */
export function checkChanges(rules: RuleSet, changes: FigureChange[], documentText: string): { accepted: FigureChange[], rejected: RejectedChange[] } {
  const figures = figuresIn(rules)
  const document = plain(documentText)
  const accepted: FigureChange[] = []
  const rejected: RejectedChange[] = []
  for (const change of changes) {
    const reason = problemWith(rules, figures, change, document)
      ?? (figureFor(figures, change) && accepted.some(a => a.code === change.code && a.field === change.field) ? 'Another change in this draft sets the same figure.' : null)
    if (reason) rejected.push({ ...change, reason })
    else accepted.push(change)
  }
  return { accepted, rejected }
}

export function describeChange(rules: RuleSet, change: FigureChange): string {
  const figure = figureFor(figuresIn(rules), change)
  if (!figure) throw new Error(`unknown figure ${change.code} ${change.field}`)
  return `${figure.name}: ${figure.label} goes from ${showFigure(figure.unit, change.old)} to ${showFigure(figure.unit, change.new)}.`
}

export function changesSince(rules: RuleSet, revision: number): string[] {
  return [...rules.earlier ?? [], { revision: rules.revision, changes: rules.changes }]
    .filter(r => r.revision > revision).sort((a, b) => a.revision - b.revision).flatMap(r => r.changes)
}
