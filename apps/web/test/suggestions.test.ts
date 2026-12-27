import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { confirmedLine, reasonsShown, stickyConfirm, undoneLine } from '../app/utils/suggestions'
import type { Db } from '../db/client'
import { claims, documentLinks } from '../db/schema'
import { addClaim, confirmClaim, confirmMany, removeClaim, undoConfirmed, updateClaim } from '../server/services/claims'
import { binDocument, saveDocument, updateDocument, type DocumentPatch, type Vault } from '../server/services/documents'
import { addChild, addTaxpayer, savePersonYear } from '../server/services/people'
import { saveChange } from '../server/services/rule-edits'
import { yearView } from '../server/services/year'
import { addChildReason } from '../shared/claimants'
import { sortSuggestions, suggestionsHeading, usualWho, type Suggestion, type UsualAmount } from '../shared/suggestions'
import { RM, emptyTables, testDb } from './db'

let n = 0
const waiting = (over: Partial<Suggestion> = {}): Suggestion => ({
  id: `c${n++}`, code: 'LIFESTYLE', amountSen: RM(25), claimant: 'self', childId: null, claimantProblem: null,
  keptTwice: null, documentIds: ['d'], vendors: ['Telco Mobile Sdn Bhd'], refused: null, ...over,
})
const all = ['self', 'spouse', 'child:k', 'child:m']
const usual = (amountSen = RM(25), over: Partial<UsualAmount> = {}): UsualAmount => ({ issuer: 'telco mobile', code: 'LIFESTYLE', amountSen, claimant: 'self', childId: null, among: all, ...over })
const known = (over: Partial<Parameters<typeof sortSuggestions>[1]> = {}) => ({ usual: [usual()], off: [], full: [], ...over })
const one = (claim: Suggestion, k = known()) => sortSuggestions([claim], k)[0]

describe('sorting suggested claims into what looks right and what to check', () => {
  it('looks right when the same issuer has a confirmed claim under the same relief for the same amount', () => {
    expect(one(waiting())).toMatchObject({ group: 'right', reasons: ['Same issuer, same amount'], hold: null, ticked: true })
  })

  it('takes any amount between the lowest and highest confirmed for that issuer and relief, and nothing outside', () => {
    const k = known({ usual: [usual(RM(20)), usual(RM(40))] })
    for (const sen of [RM(20), RM(31.5), RM(40)]) expect(one(waiting({ amountSen: sen }), k)).toMatchObject({ group: 'right', ticked: true })
    expect(one(waiting({ amountSen: RM(31.5) }), k)?.reasons).toEqual(['Same issuer, usual amount'])
    for (const sen of [RM(19.99), RM(40.01), RM(400)]) expect(one(waiting({ amountSen: sen }), k)).toMatchObject({ group: 'check', reasons: ['Amount differs from usual'], hold: null, ticked: false })
    // One confirmed amount is a range of one.
    expect(one(waiting({ amountSen: RM(26) }))).toMatchObject({ group: 'check', reasons: ['Amount differs from usual'] })
  })

  it('says a new issuer, and an issuer never claimed under this relief', () => {
    expect(one(waiting({ vendors: ['Gym'] }))).toMatchObject({ group: 'check', reasons: ['New issuer'], ticked: false, hold: null })
    expect(one(waiting(), known({ usual: [] }))).toMatchObject({ group: 'check', reasons: ['New issuer'] })
    expect(one(waiting({ code: 'MEDICAL_DENTAL' }))).toMatchObject({ group: 'check', reasons: ['New relief for this issuer'] })
  })

  it('knows an issuer however its name is printed', () => {
    expect(one(waiting({ vendors: ['TELCO MOBILE SDN. BHD. (12345-A)'] }))).toMatchObject({ group: 'right' })
    // Any one of its documents is enough.
    expect(one(waiting({ vendors: ['Shop', 'TELCO MOBILE'] }))).toMatchObject({ group: 'right' })
  })

  it('says when no document, or none that names an issuer, is on it', () => {
    expect(one(waiting({ documentIds: [], vendors: [] }))).toMatchObject({ group: 'check', reasons: ['No document'], hold: null, ticked: false })
    expect(one(waiting({ vendors: [] }))).toMatchObject({ group: 'check', reasons: ['Issuer unknown'] })
    expect(one(waiting({ vendors: ['  '] }))).toMatchObject({ group: 'check', reasons: ['Issuer unknown'] })
  })

  it('holds back a claim nobody has said who it was for, until it is answered', () => {
    expect(one(waiting({ claimant: null }))).toMatchObject({ group: 'check', reasons: ['Needs who it was for'], hold: 'who', ticked: false })
    expect(one(waiting({ claimant: 'child', childId: null }))).toMatchObject({ hold: 'who' })
    expect(one(waiting({ claimant: 'spouse', claimantProblem: 'You were not married that year.' }))).toMatchObject({ group: 'check', hold: 'who' })
    expect(one(waiting({ claimant: 'child', childId: 'k' }))).toMatchObject({ group: 'right', hold: null })
  })

  it('holds back a claim with nobody it could be for, and one whose document may be kept twice', () => {
    expect(one(waiting({ claimant: null, claimantProblem: addChildReason }))).toMatchObject({ group: 'check', reasons: ['Nobody it could be for'], hold: 'nobody', ticked: false })
    expect(one(waiting({ keptTwice: 'd' }))).toMatchObject({ group: 'check', reasons: ['Possible duplicate'], hold: 'duplicate', ticked: false })
    // The copy is settled first: who it was for is not asked of a claim that may go to the bin with it.
    expect(one(waiting({ keptTwice: 'd', claimant: null }))).toMatchObject({ reasons: ['Possible duplicate'], hold: 'duplicate' })
  })

  it('never ticks a claim that would count for nothing', () => {
    expect(one(waiting(), known({ off: ['LIFESTYLE'] }))).toMatchObject({ group: 'check', reasons: ['Relief switched off'], hold: null, ticked: false })
    // Nobody it could be for is beside the point when the relief is off, as everywhere else.
    expect(one(waiting({ claimant: null, claimantProblem: addChildReason }), known({ off: ['LIFESTYLE'] }))).toMatchObject({ reasons: ['Relief switched off'], hold: null })
    expect(one(waiting({ refused: 'ineligible' }))).toMatchObject({ group: 'check', reasons: ['Would not count'], ticked: false })
    expect(one(waiting({ refused: 'notInThisYear' }))).toMatchObject({ group: 'check', reasons: ['No such relief this year'], ticked: false })
  })

  it('says a relief is at its limit without moving the claim: confirming it is harmless and keeps the record', () => {
    expect(one(waiting(), known({ full: ['LIFESTYLE'] }))).toMatchObject({ group: 'right', reasons: ['Same issuer, same amount', 'Relief at its limit'], ticked: true, full: true })
    expect(one(waiting({ vendors: ['Gym'] }), known({ full: ['LIFESTYLE'] }))).toMatchObject({ group: 'check', reasons: ['New issuer', 'Relief at its limit'], ticked: false })
    expect(one(waiting())).toMatchObject({ full: false })
  })

  it('gives every reason to check, what holds it back first', () => {
    expect(one(waiting({ claimant: null, vendors: ['Gym'] }))?.reasons).toEqual(['Needs who it was for', 'New issuer'])
    expect(one(waiting({ claimant: null, amountSen: RM(99) }), known({ off: ['LIFESTYLE'] }))?.reasons).toEqual(['Needs who it was for', 'Relief switched off', 'Amount differs from usual'])
  })

  it('sorts a long mixed list: what looks right first, each group in the order given', () => {
    const list = Array.from({ length: 30 }, (_, i) => waiting({
      id: `m${i}`,
      vendors: i % 5 === 0 ? [] : i % 5 === 1 ? ['TELCO MOBILE SDN BHD'] : i % 5 === 2 ? ['Telco Mobile'] : i % 5 === 3 ? ['KEDAI BUKU 文具 ENTERPRISE'] : ['Telco Mobile Sdn Bhd'],
      amountSen: i % 5 === 4 ? RM(250) : RM(25),
      claimant: i === 7 ? null : 'self',
      keptTwice: i === 12 ? 'd' : null,
    }))
    const sorted = sortSuggestions(list, known())
    expect(sorted).toHaveLength(30)
    expect(new Set(sorted.map(s => s.id)).size).toBe(30)
    const right = sorted.filter(s => s.group === 'right')
    // The repeats from the telco, in capitals or not, less the one to answer and the possible duplicate.
    expect(right.map(s => s.id)).toEqual(list.filter((_, i) => (i % 5 === 1 || i % 5 === 2) && i !== 7 && i !== 12).map(c => c.id))
    expect(sorted.slice(0, right.length)).toEqual(right)
    expect(sorted.slice(right.length).map(s => s.id)).toEqual(list.filter(c => !right.some(r => r.id === c.id)).map(c => c.id))
    expect(sorted.filter(s => s.ticked)).toEqual(right)
    expect(sorted.filter(s => s.reasons.includes('Issuer unknown'))).toHaveLength(6)
    expect(sorted.filter(s => s.reasons.includes('New issuer'))).toHaveLength(6)
    expect(sorted.filter(s => s.reasons.includes('Amount differs from usual'))).toHaveLength(6)
    expect(sorted.find(s => s.id === 'm7')).toMatchObject({ hold: 'who', ticked: false })
    expect(sorted.find(s => s.id === 'm12')).toMatchObject({ hold: 'duplicate', ticked: false })
  })

  it('knows who an issuer’s bills under a relief were for, when every confirmed one agrees', () => {
    const telco = ['TELCO MOBILE SDN. BHD.']
    expect(usualWho([usual(), usual(RM(40))], telco, 'LIFESTYLE', all)).toEqual({ claimant: 'self', childId: null })
    expect(usualWho([usual(RM(25), { claimant: 'child', childId: 'k' })], telco, 'LIFESTYLE', all)).toEqual({ claimant: 'child', childId: 'k' })
    // Two answers are no pattern, and neither are two children.
    expect(usualWho([usual(), usual(RM(25), { claimant: 'spouse' })], telco, 'LIFESTYLE', all)).toBeNull()
    expect(usualWho([usual(RM(25), { claimant: 'child', childId: 'k' }), usual(RM(25), { claimant: 'child', childId: 'm' })], telco, 'LIFESTYLE', all)).toBeNull()
    // Another relief or another issuer says nothing about this one.
    expect(usualWho([usual()], telco, 'MEDICAL_DENTAL', all)).toBeNull()
    expect(usualWho([usual()], ['Gym'], 'LIFESTYLE', all)).toBeNull()
    expect(usualWho([], telco, 'LIFESTYLE', all)).toBeNull()
    expect(usualWho([usual(RM(25), { claimant: null })], telco, 'LIFESTYLE', all)).toBeNull()
  })

  it('sorts one, and none', () => {
    expect(sortSuggestions([waiting({ id: 'only' })], known())).toEqual([{ id: 'only', group: 'right', reasons: ['Same issuer, same amount'], hold: null, ticked: true, full: false }])
    expect(sortSuggestions([], known())).toEqual([])
  })
})

describe('the words around the list', () => {
  it('heads it by how many wait', () => {
    expect(suggestionsHeading(4)).toBe('4 suggestions · not counted yet')
    expect(suggestionsHeading(1)).toBe('1 suggestion · not counted yet')
  })

  it('says what a press confirmed and how many still need the person', () => {
    expect(confirmedLine(6, 2)).toBe('Confirmed 6. 2 need you:')
    expect(confirmedLine(6, 0)).toBe('Confirmed 6')
    expect(confirmedLine(1, 1)).toBe('Confirmed 1. 1 needs you:')
    expect(confirmedLine(0, 2)).toBe('Nothing confirmed. 2 need you:')
  })

  it('does not say twice that an answer is needed: the question in the row says it', () => {
    const asked = { hold: 'who' as const, reasons: ['Needs who it was for', 'New issuer'], answers: [{ claimant: 'self' as const, childId: null, name: null }] }
    expect(reasonsShown(asked)).toEqual(['New issuer'])
    expect(reasonsShown({ ...asked, reasons: ['Needs who it was for'] })).toEqual([])
    // With no answer to offer, the reason is all the row has.
    expect(reasonsShown({ ...asked, answers: [] })).toEqual(['Needs who it was for', 'New issuer'])
    expect(reasonsShown({ hold: null, reasons: ['Same issuer, same amount'], answers: [] })).toEqual(['Same issuer, same amount'])
  })

  it('keeps the button in reach once the list is longer than a screen', () => {
    expect([1, 5, 6, 30].map(n => stickyConfirm(n, false))).toEqual([false, false, true, true])
    // A document's own few claims sit in a panel that scrolls by itself.
    expect(stickyConfirm(30, true)).toBe(false)
  })

  it('says what Undo put back and what it left', () => {
    expect(undoneLine(6, 0)).toBe('6 back to suggested')
    expect(undoneLine(1, 0)).toBe('1 back to suggested')
    expect(undoneLine(5, 1)).toBe('5 back to suggested. 1 was changed since, so it stays confirmed.')
    expect(undoneLine(0, 2)).toBe('Nothing undone. 2 were changed since, so they stay confirmed.')
  })
})

describe('confirming several suggested claims in one press', () => {
  let db: Db
  let vault: Vault
  let person: string
  const roots: string[] = []
  beforeAll(async () => { db = await testDb() })
  beforeEach(async () => {
    await emptyTables(db)
    const root = await mkdtemp(join(tmpdir(), 'relio-test-'))
    roots.push(root)
    vault = { dir: join(root, 'documents'), key: 'k'.repeat(32), backupRunningFile: join(root, 'running') }
    person = (await addTaxpayer(db, { name: 'Aina', birthDate: '1990-05-01', gender: 'female' })).id
    await savePersonYear(db, person, 2026, { maritalStatus: 'single', facts: { selfIsDisabled: false, isCitizen: true } })
  })
  afterAll(() => Promise.all(roots.map(r => rm(r, { recursive: true, force: true }))))

  const png = (seed: string): Buffer => Buffer.concat([Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]), Buffer.from(seed)])
  let month = 0
  /** A receipt from the telco, each dated another month so that none looks like a copy of another. */
  async function receipt(patch: DocumentPatch = {}, year = 2026, owner = person): Promise<string> {
    month = month % 12 + 1
    const { id } = await saveDocument(db, vault, { personId: owner, year, fileName: `r${n++}.png`, bytes: png(`seed ${n}`) })
    await updateDocument(db, vault, id, { kind: 'receipt', vendor: 'Telco Mobile Sdn Bhd', totalSen: RM(25), documentDate: `${year}-${String(month).padStart(2, '0')}-12`, ...patch })
    return id
  }
  type Extra = Partial<Parameters<typeof addClaim>[1]>
  const claim = async (status: 'suggested' | 'confirmed', extra: Extra = {}, patch: DocumentPatch = {}) =>
    addClaim(db, { personId: person, year: 2026, code: 'LIFESTYLE', amountSen: RM(25), claimant: 'self', status, documentIds: [await receipt(patch, extra.year)], ...extra })
  const statusOf = async (id: string) => (await db.select().from(claims).where(eq(claims.id, id)))[0]?.status
  const view = () => yearView(db, person, 2026, '2026-12-25')

  it('pairs a suggestion with the date and issuer of its linked receipt', async () => {
    const c = await claim('suggested', {}, { documentDate: '2026-11-11' })
    expect((await view()).suggestions.find(s => s.id === c.id)).toMatchObject({
      bill: { date: '2026-11-11', issuer: 'Telco Mobile Sdn Bhd' },
    })
  })

  it('confirms those that pass and says why each of the others cannot be', async () => {
    const child = (await addChild(db, { name: 'Ben', birthDate: '2020-01-01', claimedBy: person })).id
    await addChild(db, { name: 'Cal', birthDate: '2022-01-01', claimedBy: person })
    const [a, b] = [await claim('suggested'), await claim('suggested')]
    const unsure = await claim('suggested', { code: 'CHILDCARE_NURSERY', claimant: 'child', childId: null })
    const copy = { documentDate: '2026-03-12', totalSen: RM(77) }
    const [first, second] = [await claim('suggested', {}, copy), await claim('suggested', {}, copy)]
    const done = await confirmMany(db, person, [a.id, b.id, unsure.id, first.id, second.id])
    expect(done.confirmed.map(c => c.id).sort()).toEqual([a.id, b.id].sort())
    expect(done.left).toHaveLength(3)
    expect(done.left.find(l => l.id === unsure.id)).toEqual({ id: unsure.id, reason: 'who', message: 'Say who this claim was for first.' })
    for (const id of [first.id, second.id]) expect(done.left.find(l => l.id === id)).toMatchObject({ reason: 'duplicate', message: expect.stringMatching(/kept twice/) })
    expect(await Promise.all([a, b, unsure, first, second].map(c => statusOf(c.id)))).toEqual(['confirmed', 'confirmed', 'suggested', 'suggested', 'suggested'])
    // Answered, it goes through.
    await updateClaim(db, unsure.id, { claimant: 'child', childId: child })
    expect(await confirmMany(db, person, [unsure.id])).toMatchObject({ confirmed: [{ id: unsure.id }], left: [] })
  })

  it('leaves a claim with nobody it could be for, with the reason', async () => {
    const stuck = await claim('suggested', { code: 'CHILDCARE_NURSERY', claimant: null })
    expect(await confirmMany(db, person, [stuck.id])).toEqual({ confirmed: [], already: [], left: [{ id: stuck.id, reason: 'nobody', message: addChildReason }] })
    expect(await statusOf(stuck.id)).toBe('suggested')
  })

  it('leaves a claim removed since, skips one confirmed since, and takes each id once', async () => {
    const [a, gone, done] = [await claim('suggested'), await claim('suggested'), await claim('suggested')]
    await removeClaim(db, gone.id)
    await confirmClaim(db, done.id)
    const result = await confirmMany(db, person, [a.id, a.id, gone.id, done.id])
    expect(result.confirmed.map(c => c.id)).toEqual([a.id])
    expect(result.already).toEqual([done.id])
    expect(result.left).toEqual([{ id: gone.id, reason: 'gone', message: 'It was removed.' }])
    expect(await confirmMany(db, person, [])).toEqual({ confirmed: [], already: [], left: [] })
  })

  it('never touches another person’s claim', async () => {
    const other = (await addTaxpayer(db, { name: 'Sam', birthDate: '1988-01-01', gender: 'male' })).id
    await savePersonYear(db, other, 2026, { maritalStatus: 'single', facts: {} })
    const theirs = await addClaim(db, { personId: other, year: 2026, code: 'LIFESTYLE', amountSen: RM(25), claimant: 'self', status: 'suggested' })
    const mine = await claim('suggested')
    const result = await confirmMany(db, person, [theirs.id, mine.id])
    expect(result.confirmed.map(c => c.id)).toEqual([mine.id])
    expect(result.left).toEqual([{ id: theirs.id, reason: 'gone', message: 'It was removed.' }])
    expect(await statusOf(theirs.id)).toBe('suggested')
    // Nor can undoing reach it.
    await confirmClaim(db, theirs.id)
    const [row] = await db.select().from(claims).where(eq(claims.id, theirs.id))
    expect(await undoConfirmed(db, person, [{ id: theirs.id, code: row!.code, amountSen: row!.amountSen, claimant: row!.claimant, childId: row!.childId, note: row!.note, was: { claimant: 'self', childId: null } }]))
      .toEqual({ undone: [], changed: [theirs.id] })
    expect(await statusOf(theirs.id)).toBe('confirmed')
    await expect(confirmMany(db, '00000000-0000-4000-8000-000000000000', [mine.id])).rejects.toMatchObject({ statusCode: 404 })
  })

  it('undoes exactly what the press confirmed, back to how each was', async () => {
    const before = await claim('confirmed')
    const [a, b] = [await claim('suggested'), await claim('suggested', { claimant: null })]
    const rows = () => db.select().from(claims).orderBy(claims.id)
    const was = await rows()
    const { confirmed } = await confirmMany(db, person, [a.id, b.id])
    // Confirming fills in the only possible answer. Undoing takes it out again.
    expect((await rows()).find(r => r.id === b.id)).toMatchObject({ status: 'confirmed', claimant: 'self' })
    expect(await undoConfirmed(db, person, confirmed)).toEqual({ undone: [a.id, b.id].sort(), changed: [] })
    expect(await rows()).toEqual(was)
    expect(await statusOf(before.id)).toBe('confirmed')
    // Pressed twice, it changes nothing more.
    expect(await undoConfirmed(db, person, confirmed)).toEqual({ undone: [], changed: [a.id, b.id].sort() })
    expect(await rows()).toEqual(was)
  })

  it('leaves a claim that was changed or removed after the press, and says so', async () => {
    const [a, b, c] = [await claim('suggested'), await claim('suggested'), await claim('suggested')]
    const { confirmed } = await confirmMany(db, person, [a.id, b.id, c.id])
    await updateClaim(db, b.id, { amountSen: RM(30) })
    await removeClaim(db, c.id)
    expect(await undoConfirmed(db, person, confirmed)).toEqual({ undone: [a.id], changed: [b.id, c.id].sort() })
    expect([await statusOf(a.id), await statusOf(b.id)]).toEqual(['suggested', 'confirmed'])
  })

  it('sorts the suggestions of a year by the claims confirmed before them', async () => {
    await claim('confirmed', { year: 2025 })
    await savePersonYear(db, person, 2025, { maritalStatus: 'single', facts: {} })
    const repeat = await claim('suggested')
    const dearer = await claim('suggested', { amountSen: RM(60) })
    const fresh = await claim('suggested', {}, { vendor: 'GYM KL' })
    const bare = await addClaim(db, { personId: person, year: 2026, code: 'LIFESTYLE', amountSen: RM(25), claimant: 'self', status: 'suggested' })
    const { suggestions } = await view()
    expect(suggestions.map(s => [s.id, s.group, s.reasons, s.ticked])).toEqual([
      [repeat.id, 'right', ['Same issuer, same amount'], true],
      [dearer.id, 'check', ['Amount differs from usual'], false],
      [fresh.id, 'check', ['New issuer'], false],
      [bare.id, 'check', ['No document'], false],
    ])
    // A suggestion is no pattern until it is confirmed. Then what lies between the two amounts is usual.
    const between = await claim('suggested', { amountSen: RM(40) })
    expect((await view()).suggestions.find(s => s.id === between.id)).toMatchObject({ group: 'check', reasons: ['Amount differs from usual'] })
    await confirmClaim(db, dearer.id)
    const after = (await view()).suggestions
    expect(after.find(s => s.id === between.id)).toMatchObject({ group: 'right', reasons: ['Same issuer, usual amount'], ticked: true })
    expect(after.map(s => s.id)).not.toContain(dearer.id)
    // A receipt in the bin proves nothing.
    const [link] = await db.select().from(documentLinks).where(eq(documentLinks.claimId, dearer.id))
    await binDocument(db, link!.documentId)
    expect((await view()).suggestions.find(s => s.id === between.id)).toMatchObject({ group: 'check', reasons: ['Amount differs from usual'] })
  })

  it('takes who the issuer’s confirmed claims were for, so that a repeat bill needs no answer, and saves it only with the press', async () => {
    await savePersonYear(db, person, 2026, { maritalStatus: 'married', facts: { selfIsDisabled: false, isCitizen: true } })
    await claim('confirmed', { claimant: 'spouse' })
    const repeat = await claim('suggested', { claimant: null })
    const fresh = await claim('suggested', { claimant: null }, { vendor: 'GYM KL' })
    const seen = await view()
    expect(seen.suggestions.find(s => s.id === repeat.id)).toMatchObject({ group: 'right', reasons: ['Same issuer, same amount'], hold: null, ticked: true, answers: [] })
    expect(seen.claims.find(c => c.id === repeat.id)).toMatchObject({ claimant: 'spouse', claimantProblem: null })
    expect(seen.suggestions.find(s => s.id === fresh.id)).toMatchObject({ group: 'check', hold: 'who' })
    // Looking changes nothing.
    expect((await db.select().from(claims).where(eq(claims.id, repeat.id)))[0]).toMatchObject({ status: 'suggested', claimant: null })

    const pressed = await confirmMany(db, person, [repeat.id, fresh.id])
    expect(pressed.confirmed).toEqual([expect.objectContaining({ id: repeat.id, claimant: 'spouse', was: { claimant: null, childId: null, answeredAmong: null } })])
    expect(pressed.left).toEqual([expect.objectContaining({ id: fresh.id, reason: 'who' })])
    expect((await db.select().from(claims).where(eq(claims.id, repeat.id)))[0]).toMatchObject({ status: 'confirmed', claimant: 'spouse' })
    expect(await undoConfirmed(db, person, pressed.confirmed)).toEqual({ undone: [repeat.id], changed: [] })
    expect((await db.select().from(claims).where(eq(claims.id, repeat.id)))[0]).toMatchObject({ status: 'suggested', claimant: null })
    // One by one works the same.
    await confirmClaim(db, repeat.id)
    expect((await db.select().from(claims).where(eq(claims.id, repeat.id)))[0]).toMatchObject({ status: 'confirmed', claimant: 'spouse' })
  })

  it('asks who it was for when the issuer’s confirmed claims were for different people, and judges every ticked claim by what was confirmed before the press', async () => {
    await savePersonYear(db, person, 2026, { maritalStatus: 'married', facts: { selfIsDisabled: false, isCitizen: true } })
    await claim('confirmed', { claimant: 'self' })
    const first = await claim('suggested', { claimant: 'spouse' })
    const second = await claim('suggested', { claimant: null })
    expect((await view()).suggestions.find(s => s.id === second.id)).toMatchObject({ group: 'right', hold: null })
    // Both were shown as ready, so one press takes both, in whatever order they are confirmed.
    const pressed = await confirmMany(db, person, [first.id, second.id])
    expect(pressed.left).toEqual([])
    expect(pressed.confirmed.map(c => c.claimant).sort()).toEqual(['self', 'spouse'])
    const third = await claim('suggested', { claimant: null })
    expect((await view()).suggestions.find(s => s.id === third.id)).toMatchObject({ group: 'check', hold: 'who', reasons: ['Needs who it was for'] })
    await expect(confirmClaim(db, third.id)).rejects.toMatchObject({ statusCode: 409 })
  })

  it('offers the answers a claim can have, and says a relief is switched off or at its limit', async () => {
    const ben = (await addChild(db, { name: 'Ben', birthDate: '2020-01-01', claimedBy: person })).id
    const cal = (await addChild(db, { name: 'Cal', birthDate: '2022-01-01', claimedBy: person })).id
    const unsure = await claim('suggested', { code: 'CHILDCARE_NURSERY', claimant: null })
    const mine = await claim('suggested')
    let found = (await view()).suggestions
    expect(found.find(s => s.id === unsure.id)).toMatchObject({ hold: 'who', ticked: false })
    expect(found.find(s => s.id === unsure.id)?.answers).toEqual([{ claimant: 'child', childId: ben, name: 'Ben' }, { claimant: 'child', childId: cal, name: 'Cal' }])
    expect(found.find(s => s.id === mine.id)?.answers).toEqual([])
    await claim('confirmed', { amountSen: RM(5000) })
    found = (await view()).suggestions
    expect(found.find(s => s.id === mine.id)).toMatchObject({ full: true, reasons: expect.arrayContaining(['Relief at its limit']) })
    await saveChange(db, 2026, { action: 'off', target: 'LIFESTYLE' })
    expect((await view()).suggestions.find(s => s.id === mine.id)).toMatchObject({ group: 'check', ticked: false, reasons: expect.arrayContaining(['Relief switched off']) })
  })
})
