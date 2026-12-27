import {
  DONATIONS, OWN_PREFIX, REBATES, TAX_RATES, applyEdits, conditionsIn, describeEdit, describeLimit, findRelief, flattenReliefs, isOwn, offCodes, ownCode,
  readEligibility, ruleYears, sameRule, targetName, valueIn, writeEligibility, type EditValue, type ReliefRule, type ReliefValue, type RuleEdit, type RuleSet,
} from '@relio/tax-rules'
import { and, count, eq, inArray, isNull, sql } from 'drizzle-orm'
import type { Db } from '../../db/client'
import { claims, filings, ruleEdits } from '../../db/schema'
import type { ReliefFields, RuleChange, RuleDetail, RuleFields, RulePreview, RuleRow, RulesView } from '../../shared/rules'
import { found, refuse, todayInMalaysia, type Tx } from './common'
import { listPeople } from './people'
import { changedTargets, checkYear, rulesInUse, type RulesInUse } from './rules'
import { yearView, type YearView } from './year'

export type EditSource = RuleEdit['source']

// ---- Fields, the part of a rule a person can change

function fieldsOf(value: EditValue): RuleFields {
  if (Array.isArray(value)) return { kind: 'rates', rates: value }
  if ('selfSen' in value) return { kind: 'rebates', selfSen: value.selfSen, spouseSen: value.spouseSen, incomeLimitSen: value.chargeableLimitSen }
  if ('capPercentOfIncome' in value) return { kind: 'donations', percentOfIncome: value.capPercentOfIncome }
  return { kind: 'relief', name: value.name, limit: value.cap, covers: value.covers ?? null, notes: value.notes ?? null, ...readEligibility(value.eligibility) }
}

function withFields(old: ReliefValue, { name, limit, covers, notes, claimants, conditions }: ReliefFields): ReliefValue {
  const { covers: _covers, notes: _notes, eligibility: _eligibility, ...rest } = old
  const eligibility = writeEligibility(old.eligibility, { claimants, conditions })
  return { ...rest, name, cap: limit, ...(covers && { covers }), ...(notes && { notes }), ...(eligibility && { eligibility }) }
}

function valueOf(old: EditValue, fields: RuleFields): EditValue {
  if (Array.isArray(old)) {
    if (fields.kind === 'rates') return fields.rates
  }
  else if ('selfSen' in old) {
    if (fields.kind === 'rebates') return { ...old, selfSen: fields.selfSen, spouseSen: fields.spouseSen, chargeableLimitSen: fields.incomeLimitSen }
  }
  else if ('capPercentOfIncome' in old) {
    if (fields.kind === 'donations') return { ...old, capPercentOfIncome: fields.percentOfIncome }
  }
  else if (fields.kind === 'relief') {
    // Without a claim there is no amount to hold to another kind of limit, so the engine would give it to everyone.
    if (old.automatic && fields.limit.kind !== old.cap.kind) throw refuse('This relief is given without a claim, so its kind of limit cannot change.')
    return withFields(old, fields)
  }
  throw refuse('These details are for another kind of rule.')
}

function newRelief(code: string, fields: ReliefFields): ReliefValue {
  const perChild = fields.limit.kind === 'perDependent'
  const start: ReliefValue = { code, name: fields.name, cap: fields.limit, source: '', ...(perChild && { automatic: true }) }
  return withFields(start, { ...fields, claimants: fields.claimants ?? (perChild ? ['child'] : null) })
}

// ---- Saving

export interface Saved { target: string, name: string, lines: string[] }

export async function useOrRefuse(tx: Tx, year: number): Promise<RulesInUse> {
  checkYear(year)
  return found(await rulesInUse(tx, year) ?? undefined, 'year')
}

/** One change to a year's rules at a time, so each is checked against the rules it lands on. */
export const lockRules = (tx: Tx, year: number) => tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`rules:${year}`}, 0))`)

const liveOf = (year: number, target: string) => and(eq(ruleEdits.year, year), eq(ruleEdits.target, target), isNull(ruleEdits.undoneAt))

async function undo(tx: Tx, year: number, target: string, only?: RuleEdit['action']): Promise<number> {
  const rows = await tx.update(ruleEdits).set({ undoneAt: new Date() })
    .where(and(liveOf(year, target), only && eq(ruleEdits.action, only))).returning({ id: ruleEdits.id })
  return rows.length
}

type NewEdit = Pick<RuleEdit, 'target' | 'action' | 'value' | 'parent'>

async function store(tx: Tx, use: RulesInUse, edit: NewEdit, source: EditSource): Promise<void> {
  const { year } = use.rules
  // The newest edit wins, so two within a millisecond must not tie.
  const last = Math.max(0, ...use.edits.filter(e => e.target === edit.target).map(e => Date.parse(e.createdAt)))
  const [row] = await tx.insert(ruleEdits).values({
    ...edit, year, base: valueIn(use.shipped, edit.target), source, createdAt: new Date(Math.max(Date.now(), last + 1)),
  }).returning({ id: ruleEdits.id })
  const after = await useOrRefuse(tx, year)
  const before = new Set(use.dropped.map(d => d.edit.id))
  const broken = after.dropped.find(d => d.edit.id === row?.id) ?? after.dropped.find(d => !before.has(d.edit.id))
  if (broken) throw refuse(broken.reason)
}

const NO_CHANGE = 'This is the same as the rule now, so there is nothing to save.'

/** Saves a new value for a rule that is there already. */
export async function saveValue(tx: Tx, use: RulesInUse, target: string, value: EditValue, source: EditSource): Promise<Saved> {
  const { year } = use.rules
  const name = targetName(use.rules, target)
  const old = present(use, target)
  if (offCodes(use.rules).has(target)) throw refuse(`${name} is switched off. Switch it on first.`)
  if (sameRule(old, value)) throw refuse(NO_CHANGE)
  const edit: NewEdit = { target, action: 'change', value, parent: null }
  const lines = describeEdit(use.rules, edit)
  // Back to Relio's version, so later corrections to it apply again.
  if (sameRule(valueIn(use.shipped, target), value)) await undo(tx, year, target)
  else await store(tx, use, edit, source)
  return { target, name, lines }
}

export async function saveAdded(tx: Tx, use: RulesInUse, value: ReliefValue, parent: string | null, source: EditSource): Promise<Saved> {
  if (flattenReliefs(use.rules.reliefs).some(r => r.name.toLowerCase() === value.name.toLowerCase())) throw refuse('There is already a relief with this name.')
  const edit: NewEdit = { target: value.code, action: 'add', value, parent }
  const lines = describeEdit(use.rules, edit)
  await store(tx, use, edit, source)
  return { target: value.code, name: value.name, lines }
}

export async function saveOff(tx: Tx, use: RulesInUse, target: string, source: EditSource): Promise<Saved> {
  const name = targetName(use.rules, target)
  if (!('code' in present(use, target))) throw refuse('Only a relief can be switched off.')
  if (offCodes(use.rules).has(target)) throw refuse(`${name} is switched off already.`)
  const edit: NewEdit = { target, action: 'off', value: null, parent: null }
  const lines = describeEdit(use.rules, edit)
  await store(tx, use, edit, source)
  return { target, name, lines }
}

function present(use: RulesInUse, target: string): EditValue {
  const value = valueIn(use.rules, target)
  if (!value) throw refuse(`This relief is not in your ${use.rules.year} rules.`, 404)
  return value
}

async function claimsUnder(tx: Tx, year: number, codes: string[]): Promise<number> {
  const [row] = await tx.select({ n: count() }).from(claims).where(and(eq(claims.year, year), inArray(claims.code, codes)))
  return row?.n ?? 0
}

async function switchOn(tx: Tx, use: RulesInUse, target: string): Promise<Saved> {
  const name = targetName(use.rules, target)
  present(use, target)
  const off = offCodes(use.rules)
  if (!off.has(target)) throw refuse(`${name} is switched on already.`)
  if (!findRelief(use.rules, target)?.off) {
    const heading = flattenReliefs(use.rules.reliefs).find(r => r.off && flattenReliefs(r.children ?? []).some(c => c.code === target))
    throw refuse(`${name} is inside ${heading?.name ?? 'a heading'}, which is switched off. Switch that on instead.`)
  }
  await undo(tx, use.rules.year, target, 'off')
  return { target, name, lines: [`${name} is switched on. Its claims can count again.`] }
}

async function useShipped(tx: Tx, use: RulesInUse, target: string): Promise<Saved> {
  const { year } = use.rules
  const name = targetName(use.rules, target)
  const own = isOwn(target)
  if (own && await claimsUnder(tx, year, [target])) throw refuse(`${name} has claims in ${year}, so it cannot be removed. Switch it off instead.`)
  const shipped = valueIn(use.shipped, target)
  const lines = [
    ...own ? [`${name} is removed.`] : [],
    ...shipped ? describeEdit(use.rules, { target, action: 'change', value: shipped, parent: null }) : [],
    ...!own && findRelief(use.rules, target)?.off ? [`${name} is switched on. Its claims can count again.`] : [],
  ]
  if (!await undo(tx, year, target)) throw refuse('You have not changed this rule.')
  return { target, name, lines }
}

async function keepMine(tx: Tx, use: RulesInUse, target: string): Promise<Saved> {
  const mine = use.conflicts.filter(c => c.edit.target === target)
  if (!mine.length) throw refuse('There is nothing to settle for this rule.')
  for (const { edit, shipped } of mine) await tx.update(ruleEdits).set({ base: shipped }).where(eq(ruleEdits.id, edit.id))
  return { target, name: targetName(use.rules, target), lines: [] }
}

async function apply(tx: Tx, year: number, change: RuleChange, source: EditSource): Promise<Saved> {
  await lockRules(tx, year)
  const use = await useOrRefuse(tx, year)
  switch (change.action) {
    case 'change': return saveValue(tx, use, change.target, valueOf(present(use, change.target), change.fields), source)
    case 'add': {
      const taken = new Set([...flattenReliefs(use.rules.reliefs).map(r => r.code), ...await usedCodes(tx, year)])
      return saveAdded(tx, use, newRelief(ownCode(change.fields.name, taken), change.fields), change.parent, source)
    }
    case 'off': return saveOff(tx, use, change.target, source)
    case 'on': return switchOn(tx, use, change.target)
    case 'useShipped': return useShipped(tx, use, change.target)
    case 'keepMine': return keepMine(tx, use, change.target)
  }
}

/** Codes an added relief must not take: its claims would become the new one's. */
export async function usedCodes(tx: Tx, year: number): Promise<string[]> {
  const [edited, claimed] = [
    await tx.selectDistinct({ code: ruleEdits.target }).from(ruleEdits).where(and(eq(ruleEdits.year, year), isNull(ruleEdits.undoneAt))),
    await tx.selectDistinct({ code: claims.code }).from(claims).where(sql`starts_with(${claims.code}, ${OWN_PREFIX})`),
  ]
  return [...edited, ...claimed].map(r => r.code)
}

/** Where a change the person typed comes from: a name, or the address of a page. */
function sourceFrom(typed: string | undefined): EditSource {
  const title = typed?.trim()
  if (!title) return { title: 'Your change', url: null, quotes: [] }
  const url = /^https?:\/\/\S+$/i.test(title) && URL.canParse(title) ? new URL(title) : null
  return { title: url?.hostname ?? title, url: url?.href ?? null, quotes: [] }
}

export async function saveChange(db: Db, year: number, change: RuleChange, source?: string): Promise<{ target: string }> {
  const { target } = await db.transaction(tx => apply(tx, year, change, sourceFrom(source)))
  return { target }
}

/** Clears a stored change that no longer works, so it is not in use. */
export async function removeUnused(db: Db, id: string): Promise<void> {
  await db.transaction(async (tx) => {
    const stillThere = and(eq(ruleEdits.id, id), isNull(ruleEdits.undoneAt))
    const { year } = found((await tx.select({ year: ruleEdits.year }).from(ruleEdits).where(stillThere))[0], 'change')
    await lockRules(tx, year)
    const use = await useOrRefuse(tx, year)
    if (![...use.dropped.map(d => d.edit.id), ...use.unreadable.map(u => u.id)].includes(id)) throw refuse('This change is in use. Open its rule to take it back.')
    await tx.update(ruleEdits).set({ undoneAt: new Date() }).where(stillThere)
  })
}

// ---- Previewing

class RollBack extends Error {}

/** Tax for each taxpayer who has not filed the year. A couple gets the cheaper way of filing. */
async function estimates(tx: Tx, year: number, today: string) {
  const filed = new Set((await tx.select({ id: filings.personId }).from(filings).where(eq(filings.year, year))).map(f => f.id))
  const views: YearView[] = []
  for (const person of await listPeople(tx)) {
    if (person.role === 'taxpayer' && !filed.has(person.id)) views.push(await yearView(tx, person.id, year, today))
  }
  const taxOf = ({ person, confirmed, household }: YearView): number => {
    // With one of them filed, they can no longer choose to file together.
    if (household?.best.kind !== 'joint' || !person.spouseId || filed.has(person.spouseId)) return confirmed.taxSen
    return household.best.under === person.id ? household.best.totalSen : 0
  }
  return {
    people: views.map(v => ({ personId: v.person.id, name: v.person.name, sen: taxOf(v) })),
    counted: new Set(views.flatMap((v) => {
      const claimed = new Set(v.claims.map(c => c.id))
      return v.confirmed.claims.filter(c => c.status === 'counted' && claimed.has(c.id)).map(c => c.id)
    })),
  }
}

/** Runs a real save, looks at what it did, and takes it back. */
export async function previewOf(db: Db, year: number, save: (tx: Tx) => Promise<string[]>, today = todayInMalaysia()): Promise<RulePreview> {
  checkYear(year)
  let preview: RulePreview | undefined
  await db.transaction(async (tx) => {
    // First, or another save could land between the two looks.
    await lockRules(tx, year)
    const before = await estimates(tx, year, today)
    const lines = await save(tx)
    const after = await estimates(tx, year, today)
    const afterOf = new Map(after.people.map(p => [p.personId, p.sen]))
    preview = {
      lines,
      estimates: before.people.map(({ personId, name, sen }) => ({ personId, name, beforeSen: sen, afterSen: afterOf.get(personId) ?? sen })),
      claimsStopped: [...before.counted].filter(id => !after.counted.has(id)).length,
    }
    throw new RollBack()
  }).catch((error: unknown) => { if (!(error instanceof RollBack)) throw error })
  return found(preview, 'preview')
}

export const previewChange = (db: Db, year: number, change: RuleChange, today?: string): Promise<RulePreview> =>
  previewOf(db, year, async tx => (await apply(tx, year, change, sourceFrom(undefined))).lines, today)

// ---- Reading

function rowsIn(use: RulesInUse): Map<string, RuleRow> {
  const off = offCodes(use.rules)
  const changed = changedTargets(use)
  // Adding a relief is not a change to it.
  const edited = new Set(use.applied.filter(e => e.action !== 'add').map(e => e.target))
  const conflicts = new Set(use.conflicts.map(c => c.edit.target))
  const fixedSen = (relief: ReliefRule | undefined): number | null => relief?.cap.kind === 'fixed' ? relief.cap.sen : null
  const row = (target: string, depth: number, above?: ReliefRule): [string, RuleRow] => {
    const value = valueIn(use.rules, target)
    const [ownSen, aboveSen] = [fixedSen(findRelief(use.rules, target) ?? undefined), fixedSen(above)]
    return [target, {
      target, name: targetName(use.rules, target), limit: value && describeLimit(value), depth, off: off.has(target),
      restricted: ownSen !== null && aboveSen !== null && ownSen < aboveSen,
      changed: changed.has(target) && edited.has(target), own: isOwn(target), conflict: conflicts.has(target),
    }]
  }
  const nested = (list: ReliefRule[], depth: number, above?: ReliefRule): [string, RuleRow][] => list.flatMap(r => [row(r.code, depth, above), ...nested(r.children ?? [], depth + 1, r)])
  return new Map([...nested(use.rules.reliefs, 0), ...[TAX_RATES, REBATES, DONATIONS].map(target => row(target, 0))])
}

export async function rulesList(db: Db, year: number): Promise<RulesView> {
  const use = await useOrRefuse(db, year)
  const rows = [...rowsIn(use).values()]
  const isOther = ({ target }: RuleRow): boolean => target === TAX_RATES || target === REBATES || target === DONATIONS
  const nameOf = (target: string, value?: EditValue | null): string => value && 'name' in value ? value.name : targetName(use.rules, target)
  const [filed] = await db.select({ id: filings.personId }).from(filings).where(eq(filings.year, year)).limit(1)
  return {
    year, years: ruleYears(), reliefs: rows.filter(r => !isOther(r)), others: rows.filter(isOther),
    notUsed: [
      ...use.dropped.map(({ edit, reason }) => ({ id: edit.id, name: nameOf(edit.target, edit.value ?? edit.base), reason })),
      ...use.unreadable.map(({ id, target }) => ({ id, name: nameOf(target), reason: 'This change is not in a form that can be read.' })),
    ],
    filed: filed !== undefined,
  }
}

/** Old to new, for what Relio changed after the person's edit was made. */
function relioChanges(shipped: RuleSet, { edit, shipped: value }: RulesInUse['conflicts'][number]): string[] {
  const { target } = edit
  const then = applyEdits(shipped, [{ ...edit, action: 'change', value: edit.base, base: value }]).rules
  return describeEdit(then, { target, action: 'change', value, parent: null })
}

function sourceOf(use: RulesInUse, target: string, value: EditValue): EditSource {
  const edit = use.applied.findLast(e => e.target === target)
  if (edit) return edit.source
  // The ruling on rebates is also the one with the rates, which cite nothing themselves.
  const cited = use.rules.sources[Array.isArray(value) ? use.shipped.rebates.source : value.source]
  return { title: cited?.title ?? 'Relio', url: cited?.url ?? null, quotes: [] }
}

export async function ruleDetail(db: Db, year: number, target: string): Promise<RuleDetail> {
  const use = await useOrRefuse(db, year)
  const value = present(use, target)
  const row = found(rowsIn(use).get(target), 'rule')
  const relief = findRelief(use.rules, target)
  const inside = flattenReliefs(relief?.children ?? [])
  const conflict = use.conflicts.find(c => c.edit.target === target)
  return {
    ...row, year, fields: fieldsOf(value), conditionWords: relief ? conditionsIn(relief) : [],
    differences: [
      ...row.own ? [] : describeEdit(use.shipped, { target, action: 'change', value, parent: null }),
      ...relief?.off ? ['It is switched off.'] : [],
    ],
    relioChanged: conflict ? relioChanges(use.shipped, conflict) : null,
    source: sourceOf(use, target, value),
    inside: inside.map(r => r.name),
    claims: relief ? await claimsUnder(db, year, [target, ...inside.map(r => r.code)]) : 0,
  }
}
