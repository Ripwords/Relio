import {
  DONATION_APPROVED, GIFT_GOVERNMENT, TRAVEL_LEVY, ZAKAT, applyEdits, findRelief, offCodes, ruleEditSchema, rulesFor, sameRule, targetName, valueIn, type AppliedEdits, type RuleEdit, type RuleSet,
} from '@relio/tax-rules'
import { and, asc, eq, isNull } from 'drizzle-orm'
import { ruleEdits } from '../../db/schema'
import { refuse, type Tx } from './common'
import { lawOf, type LawFact } from './rule-law'

/** Claims that are not reliefs, so the rules of a year do not name them. */
export const otherClaimNames: Record<string, string> = {
  [DONATION_APPROVED]: 'Donation to an approved body',
  [GIFT_GOVERNMENT]: 'Gift to the government',
  [ZAKAT]: 'Zakat',
  [TRAVEL_LEVY]: 'Departure levy for umrah or a pilgrimage',
}

export interface RulesInUse extends AppliedEdits {
  /** Relio's own rules for the year, as law once the Act behind them has been seen. */
  shipped: RuleSet
  /** The Act Relio saw make this year law. Null for a year shipped as law, and one still waiting. */
  law: LawFact | null
  /** Every edit that has not been undone and can be read, oldest first. */
  edits: RuleEdit[]
  /** Stored edits that cannot be read at all. */
  unreadable: { id: string, target: string }[]
}

/**
 * A year's rules with the owner's edits over them, and what became of each edit.
 * This is the one place a year turns from provisional to law, so everything that reads its status agrees.
 */
export async function rulesInUse(db: Tx, year: number): Promise<RulesInUse | null> {
  const bundled = rulesFor(year)
  if (!bundled) return null
  const law = await lawOf(db, bundled)
  const shipped: RuleSet = law ? { ...bundled, status: 'law' } : bundled
  const rows = await db.select().from(ruleEdits).where(and(eq(ruleEdits.year, year), isNull(ruleEdits.undoneAt)))
    .orderBy(asc(ruleEdits.createdAt), asc(ruleEdits.id))
  const edits: RuleEdit[] = []
  const unreadable: RulesInUse['unreadable'] = []
  for (const { undoneAt: _undoneAt, ...row } of rows) {
    const read = ruleEditSchema.safeParse({ ...row, createdAt: row.createdAt.toISOString() })
    if (read.success) edits.push(read.data)
    else unreadable.push({ id: row.id, target: row.target })
  }
  return { ...applyEdits(shipped, edits), shipped, law, edits, unreadable }
}

/** The rules to work out a year with. Null when Relio has none for it. */
export const rulesIn = async (db: Tx, year: number): Promise<RuleSet | null> => (await rulesInUse(db, year))?.rules ?? null

const noRules = (year: number) => refuse(`There are no rules for ${year} yet.`, 404)

/** For what only needs the year to have rules. The owner's edits never add or remove a year. */
export function checkYear(year: number): void {
  if (!rulesFor(year)) throw noRules(year)
}

export async function rulesOrRefuse(db: Tx, year: number): Promise<RuleSet> {
  const rules = await rulesIn(db, year)
  if (!rules) throw noRules(year)
  return rules
}

/** Why nothing can be claimed under a relief that is switched off. Null when it is not. */
export const offReason = (rules: RuleSet, code: string): string | null =>
  offCodes(rules).has(code) ? `${findRelief(rules, code)?.name ?? 'This relief'} is switched off in your ${rules.year} rules.` : null

/** Targets the owner's rules treat differently from Relio's. */
export function changedTargets({ applied, shipped }: Pick<RulesInUse, 'applied' | 'shipped'>): Set<string> {
  return new Set(applied.filter(e => e.action === 'off' || !sameRule(e.value, valueIn(shipped, e.target))).map(e => e.target))
}

/** Names of the rules the owner changed, in the order they were changed. */
export async function changedRuleNames(db: Tx, year: number): Promise<string[]> {
  const use = await rulesInUse(db, year)
  return use ? [...changedTargets(use)].map(target => targetName(use.rules, target)) : []
}
