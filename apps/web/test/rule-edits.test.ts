import { flattenReliefs, ruleYears, rulesFor, valueIn, type ReliefValue } from '@relio/tax-rules'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '../db/client'
import { claims, filings, ruleEdits } from '../db/schema'
import { addClaim } from '../server/services/claims'
import { fileYear } from '../server/services/filing'
import { addSource } from '../server/services/income'
import { addTaxpayer, savePersonYear } from '../server/services/people'
import { previewChange, removeUnused, ruleDetail, rulesList, saveChange } from '../server/services/rule-edits'
import { rulesIn } from '../server/services/rules'
import { claimChoices, yearView } from '../server/services/year'
import { zRuleChange } from '../server/utils/rule-change'
import type { ReliefFields, RuleChange } from '../shared/rules'
import { RM, emptyTables, testDb } from './db'

const YEAR = 2026
const TODAY = '2026-12-25'
let db: Db
let aina: string
beforeAll(async () => { db = await testDb() })
beforeEach(async () => {
  await emptyTables(db)
  aina = await earner('Aina', 8000)
})

async function earner(name: string, monthly: number, spouseOf?: string, gender: 'male' | 'female' = 'female'): Promise<string> {
  const { id } = await addTaxpayer(db, { name, birthDate: '1990-01-01', gender, spouseOf })
  await addSource(db, { personId: id, kind: 'job', name: 'Job', startDate: '2026-01-01', monthlySen: RM(monthly) })
  return id
}
const claim = (code: string, ringgit: number, personId = aina, year = YEAR) =>
  addClaim(db, { personId, year, code, amountSen: RM(ringgit), claimant: 'self', status: 'confirmed' })
const view = (id = aina, year = YEAR) => yearView(db, id, year, TODAY)
const tax = async (id = aina) => (await view(id)).confirmed.taxSen
const detail = (target: string, year = YEAR) => ruleDetail(db, year, target)
const save = (change: RuleChange, source?: string) => saveChange(db, YEAR, change, source)
const preview = (change: RuleChange) => previewChange(db, YEAR, change, TODAY)
const rows = () => db.select().from(ruleEdits)
const shipped = (code: string) => valueIn(rulesFor(YEAR)!, code) as ReliefValue

async function reliefFields(target: string, over: Partial<ReliefFields> = {}): Promise<ReliefFields> {
  const { fields } = await detail(target)
  if (fields.kind !== 'relief') throw new Error('not a relief')
  return { ...fields, ...over }
}
const limited = async (target: string, ringgit: number): Promise<RuleChange> =>
  ({ action: 'change', target, fields: await reliefFields(target, { limit: { kind: 'fixed', sen: RM(ringgit) } }) })
const own = (over: Partial<ReliefFields> = {}): RuleChange =>
  ({ action: 'add', parent: null, fields: { kind: 'relief', name: 'Bicycle', limit: { kind: 'fixed', sen: RM(1000) }, covers: null, notes: null, claimants: null, conditions: [], ...over } })

describe('looking at the rules', () => {
  it('marks a relief whose limit is lower than the one it is inside as a restriction, from the rules of the year alone', async () => {
    const rows = (await rulesList(db, YEAR)).reliefs
    const rules = rulesFor(YEAR)!
    const lower = flattenReliefs(rules.reliefs).flatMap(r => (r.children ?? []).filter(c => r.cap.kind === 'fixed' && c.cap.kind === 'fixed' && c.cap.sen < r.cap.sen).map(c => c.code))
    expect(lower).toEqual(expect.arrayContaining(['MEDICAL_DENTAL', 'EPF_CONTRIBUTION', 'LIFE_INSURANCE']))
    expect(rows.filter(r => r.restricted).map(r => r.target).sort()).toEqual([...lower].sort())
    expect(rows.find(r => r.target === 'MEDICAL_DENTAL')).toMatchObject({ depth: 1, limit: 'RM 1,000', restricted: true })
    expect(rows.find(r => r.target === 'MEDICAL_SERIOUS')).toMatchObject({ depth: 0, restricted: false })
  })
  it('opens every rule of every year, and saving it unchanged is refused', async () => {
    for (const year of ruleYears()) {
      const list = await rulesList(db, year)
      expect(list.reliefs.map(r => r.target)).toEqual(flattenReliefs(rulesFor(year)!.reliefs).map(r => r.code))
      expect(list.others).toHaveLength(3)
      for (const { target } of [...list.reliefs, ...list.others]) {
        const { fields, differences, source } = await detail(target, year)
        expect(differences).toEqual([])
        expect(source.title).not.toBe('')
        // The fields a screen sends back must pass the route's own check, and be the identical rule.
        const change = zRuleChange.parse(JSON.parse(JSON.stringify({ action: 'change', target, fields })))
        await expect(saveChange(db, year, change)).rejects.toThrow('same as the rule now')
      }
    }
  })
  it('refuses a year or a rule that does not exist', async () => {
    await expect(rulesList(db, 2010)).rejects.toThrow('no rules for 2010')
    await expect(detail('NOPE')).rejects.toThrow('not in your 2026 rules')
  })
})

describe('changing a rule', () => {
  it('previews exactly what saving does, and leaves nothing behind', async () => {
    await claim('LIFESTYLE', 5000)
    const before = await tax()
    const change = await limited('LIFESTYLE', 4000)
    const seen = await preview(change)
    expect(seen.lines).toHaveLength(1)
    expect(seen.lines[0]).toContain('RM 4,000')
    expect(await rows()).toEqual([])
    expect(await tax()).toBe(before)
    await save(change, 'https://www.example.gov.my/act')
    expect(seen.estimates).toEqual([{ personId: aina, name: 'Aina', beforeSen: before, afterSen: await tax() }])
    expect(await tax()).toBeLessThan(before)
    expect(await detail('LIFESTYLE')).toMatchObject({
      changed: true, own: false, conflict: false, claims: 1, source: { title: 'www.example.gov.my', url: 'https://www.example.gov.my/act' },
    })
    expect((await rulesList(db, YEAR)).reliefs.filter(r => r.changed).map(r => r.target)).toEqual(['LIFESTYLE'])
  })
  it('keeps what a person cannot edit', async () => {
    await save(await limited('LIFESTYLE', 4000))
    const { cap: _cap, ...rest } = shipped('LIFESTYLE')
    expect((await rows())[0]?.value).toMatchObject(rest)
  })
  it('changes one year only', async () => {
    const last = await rulesIn(db, 2025)
    await save(await limited('LIFESTYLE', 4000))
    expect(await rulesIn(db, 2025)).toEqual(last)
  })
  it('goes back to Relio’s rule, by request or by typing the same thing', async () => {
    const original = await reliefFields('LIFESTYLE')
    await save(await limited('LIFESTYLE', 4000))
    await save({ action: 'change', target: 'LIFESTYLE', fields: original })
    expect(await rulesIn(db, YEAR)).toEqual(rulesFor(YEAR))
    await save(await limited('LIFESTYLE', 4000))
    await save({ action: 'useShipped', target: 'LIFESTYLE' })
    expect(await rulesIn(db, YEAR)).toEqual(rulesFor(YEAR))
    await expect(save({ action: 'useShipped', target: 'LIFESTYLE' })).rejects.toThrow('not changed this rule')
  })
  it('changes rates, rebates and donations', async () => {
    const before = await tax()
    const { fields } = await detail('TAX_RATES')
    if (fields.kind !== 'rates') throw new Error('not rates')
    await save({ action: 'change', target: 'TAX_RATES', fields: { kind: 'rates', rates: fields.rates.map(r => ({ ...r, rateBp: Math.floor(r.rateBp / 2) })) } })
    expect(await tax()).toBeLessThan(before)
    await save({ action: 'change', target: 'REBATES', fields: { kind: 'rebates', selfSen: RM(500), spouseSen: RM(500), incomeLimitSen: RM(40_000) } })
    await save({ action: 'change', target: 'DONATIONS', fields: { kind: 'donations', percentOfIncome: 12 } })
    expect((await rulesList(db, YEAR)).others.map(r => r.changed)).toEqual([true, true, true])
  })
  it('refuses details of another kind of rule', async () => {
    await expect(save({ action: 'change', target: 'LIFESTYLE', fields: { kind: 'donations', percentOfIncome: 5 } })).rejects.toThrow('another kind of rule')
    expect(await rows()).toEqual([])
  })
})

describe('switching a relief off', () => {
  it('stops its claims counting, keeps them, and switches back on', async () => {
    await claim('LIFESTYLE', 2000)
    const before = await tax()
    expect(await preview({ action: 'off', target: 'LIFESTYLE' })).toMatchObject({ claimsStopped: 1 })
    await save({ action: 'off', target: 'LIFESTYLE' })
    const off = await view()
    expect(off.off).toContain('LIFESTYLE')
    expect(off.claims).toHaveLength(1)
    expect(off.confirmed.taxSen).toBeGreaterThan(before)
    expect((await claimChoices(db, YEAR)).map(c => c.code)).not.toContain('LIFESTYLE')
    await expect(claim('LIFESTYLE', 10)).rejects.toThrow(`${shipped('LIFESTYLE').name} is switched off in your 2026 rules.`)
    await expect(save({ action: 'off', target: 'LIFESTYLE' })).rejects.toThrow('already')
    await expect(save(await limited('LIFESTYLE', 9))).rejects.toThrow('Switch it on first')
    await save({ action: 'on', target: 'LIFESTYLE' })
    expect(await tax()).toBe(before)
    await expect(save({ action: 'on', target: 'LIFESTYLE' })).rejects.toThrow('already')
  })
  it('keeps the person’s own limit when it is switched back on', async () => {
    await save(await limited('LIFESTYLE', 4000))
    await save({ action: 'off', target: 'LIFESTYLE' })
    await save({ action: 'on', target: 'LIFESTYLE' })
    expect((await reliefFields('LIFESTYLE')).limit).toEqual({ kind: 'fixed', sen: RM(4000) })
  })
  it('takes what is inside a heading with it', async () => {
    const heading = flattenReliefs(rulesFor(YEAR)!.reliefs).find(r => r.children?.length)!
    const child = heading.children![0]!
    await save({ action: 'off', target: heading.code })
    expect((await view()).off).toEqual(expect.arrayContaining([heading.code, child.code]))
    await expect(save({ action: 'on', target: child.code })).rejects.toThrow(`inside ${heading.name}`)
  })
  it('refuses for tax rates', async () => {
    await expect(save({ action: 'off', target: 'TAX_RATES' })).rejects.toThrow('Only a relief')
  })
  it('does not suggest a relief worked out from pay', async () => {
    const suggested = (await view()).suggested.map(s => s.code)
    expect(suggested.length).toBeGreaterThan(0)
    for (const target of suggested) await save({ action: 'off', target })
    expect((await view()).suggested).toEqual([])
  })
})

describe('a relief the person added', () => {
  it('works like any other, from adding to removing', async () => {
    const before = await tax()
    const { target } = await save(own(), 'Budget speech')
    expect(target).toMatch(/^OWN_/)
    expect((await claimChoices(db, YEAR)).map(c => c.code)).toContain(target)
    expect((await claimChoices(db, 2025)).map(c => c.code)).not.toContain(target)
    await claim(target, 1500)
    expect(await tax()).toBeLessThan(before)
    expect((await view()).confirmed.reliefs.find(r => r.code === target)).toMatchObject({ name: 'Bicycle', allowedSen: RM(1000) })
    expect(await detail(target)).toMatchObject({ own: true, changed: false, differences: [], claims: 1, source: { title: 'Budget speech', url: null } })
    await expect(save(own({ name: 'bicycle' }))).rejects.toThrow('already a relief')

    await save(await limited(target, 1200))
    expect((await view()).confirmed.reliefs.find(r => r.code === target)?.allowedSen).toBe(RM(1200))
    await expect(save({ action: 'useShipped', target })).rejects.toThrow('Switch it off instead')
    await db.delete(claims)
    await save({ action: 'useShipped', target })
    expect(await rulesIn(db, YEAR)).toEqual(rulesFor(YEAR))
  })
  it('never inherits the claims of another year’s relief', async () => {
    const first = await saveChange(db, 2025, own())
    await claim(first.target, 100, aina, 2025)
    expect((await save(own({ name: 'Bicycle' }))).target).not.toBe(first.target)
  })
})

describe('when Relio changes the same rule', () => {
  /** As if Relio's rule was RM 2,000 when the person made their change. */
  const olderBase = async () => {
    await save(await limited('LIFESTYLE', 4000))
    await db.update(ruleEdits).set({ base: { ...shipped('LIFESTYLE'), cap: { kind: 'fixed', sen: RM(2000) } } })
  }
  it('shows both sides, and keeps the person’s when asked', async () => {
    await olderBase()
    const shown = await detail('LIFESTYLE')
    expect(shown.conflict).toBe(true)
    expect(shown.relioChanged?.join()).toMatch(/RM 2,000.*RM 2,500/)
    await save({ action: 'keepMine', target: 'LIFESTYLE' })
    expect(await detail('LIFESTYLE')).toMatchObject({ conflict: false, relioChanged: null, changed: true })
    expect((await reliefFields('LIFESTYLE')).limit).toEqual({ kind: 'fixed', sen: RM(4000) })
    await expect(save({ action: 'keepMine', target: 'LIFESTYLE' })).rejects.toThrow('nothing to settle')
  })
  it('uses Relio’s when asked', async () => {
    await olderBase()
    await save({ action: 'useShipped', target: 'LIFESTYLE' })
    expect(await detail('LIFESTYLE')).toMatchObject({ conflict: false, changed: false })
  })
})

it('still opens a year whose stored changes are broken, and says which are not used', async () => {
  const before = await tax()
  const source = { title: 'x', url: null, quotes: [] }
  await db.insert(ruleEdits).values([
    { year: YEAR, target: 'LIFESTYLE', action: 'change', value: { nonsense: true }, base: null, parent: null, source },
    { year: YEAR, target: 'GONE', action: 'off', value: null, base: null, parent: null, source },
  ])
  expect(await tax()).toBe(before)
  const { notUsed } = await rulesList(db, YEAR)
  expect(notUsed).toHaveLength(2)
  for (const { reason } of notUsed) expect(reason).toMatch(/\.$/)
  await save({ action: 'off', target: 'SSPN' })
  for (const { id } of notUsed) await removeUnused(db, id)
  expect((await rulesList(db, YEAR)).notUsed).toEqual([])
  // One that is in use is taken back from its own page, never from here.
  const inUse = (await rows()).find(r => r.target === 'SSPN')!
  await expect(removeUnused(db, inUse.id)).rejects.toThrow('in use')
  await expect(removeUnused(db, notUsed[0]!.id)).rejects.toThrow()
  await save(await limited('LIFESTYLE_SPORTS', 3000))
})

describe('who a change reaches', () => {
  it('leaves a filed year as it was filed', async () => {
    await claim('LIFESTYLE', 5000)
    await fileYear(db, { personId: aina, year: YEAR, filedOn: '2027-02-01', type: 'separate' }, '2027-03-02')
    const [before] = await db.select().from(filings)
    const change = await limited('LIFESTYLE', 4000)
    expect((await preview(change)).estimates).toEqual([])
    await save(change)
    expect((await db.select().from(filings))[0]).toEqual(before)
    expect((await rulesList(db, YEAR)).filed).toBe(true)
  })
  it('adds a couple’s estimates up to the cheaper way of filing', async () => {
    const badrul = await earner('Badrul', 200, aina, 'male')
    for (const id of [aina, badrul]) {
      await savePersonYear(db, id, YEAR, { maritalStatus: 'married', facts: { selfIsDisabled: false, livedWithSpouseAllYear: true, isCitizen: true } })
    }
    await claim('LIFESTYLE', 5000)
    const change = await limited('LIFESTYLE', 4000)
    const best = async () => (await view()).household?.best
    const before = await best()
    const { estimates } = await preview(change)
    await save(change)
    const after = await best()
    expect([before?.kind, after?.kind]).toEqual(['joint', 'joint'])
    const sum = (key: 'beforeSen' | 'afterSen') => estimates.reduce((n, e) => n + e[key], 0)
    expect(estimates).toHaveLength(2)
    expect([sum('beforeSen'), sum('afterSen')]).toEqual([before?.totalSen, after?.totalSen])
  })
})

describe('what the route accepts', () => {
  it('refuses half-formed changes', async () => {
    const fields = await reliefFields('LIFESTYLE')
    const bad = (over: object) => zRuleChange.safeParse({ action: 'change', target: 'LIFESTYLE', fields: { ...fields, ...over } }).success
    expect(bad({})).toBe(true)
    for (const over of [{ name: ' ' }, { limit: { kind: 'fixed', sen: -1 } }, { claimants: [] }, { conditions: [[]] }, { extra: 1 }, { conditions: [[{ op: 'claimant', in: ['self'] }]] }]) {
      expect(bad(over)).toBe(false)
    }
    expect(zRuleChange.safeParse({ action: 'delete', target: 'LIFESTYLE' }).success).toBe(false)
  })
})
