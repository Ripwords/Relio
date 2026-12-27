import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { recordLine, repeatDone, repeatLines, waitingLine } from '../app/utils/records'
import type { Db } from '../db/client'
import { claims, documentLinks, documents } from '../db/schema'
import { addClaim } from '../server/services/claims'
import { listDocuments, saveDocument, updateDocument, type DocumentPatch, type Vault } from '../server/services/documents'
import { addChild, addTaxpayer, savePersonYear } from '../server/services/people'
import { claimRepeats, repeatHabits, undoRepeats } from '../server/services/repeat-bills'
import { saveChange } from '../server/services/rule-edits'
import { yearView } from '../server/services/year'
import { askOf, waitingCounts, type RecordRole } from '../shared/records'
import { BY_PREMIUM, habitFor, habitsOf, reliefFull, repeatOffer, type PastClaim } from '../shared/repeat-bills'
import { RM, emptyTables, testDb } from './db'

const eqId = (id: string) => eq(claims.id, id)
const telco = { key: 'telco mobile', name: 'Telco Mobile' }
const gym = { key: 'gym', name: 'Gym' }
let n = 0
const bill = (over: Partial<Parameters<typeof repeatOffer>[0][number]> = {}) => ({ id: `d${n++}`, role: 'unusedReceipt' as RecordRole, issuer: telco, totalSen: RM(25), duplicateOf: [] as string[], year: 2026, documentDate: '2026-03-12' as string | null, ...over })
const past = (over: Partial<PastClaim> = {}): PastClaim => ({ issuer: telco.key, year: 2026, code: 'LIFESTYLE', claimant: 'self', childId: null, among: null, ...over })
const claimable = ['LIFESTYLE', 'MEDICAL_DENTAL', ...BY_PREMIUM]
const lifestyle = { issuer: telco.key, code: 'LIFESTYLE', claimant: 'self' as const, childId: null }

describe('what an issuer’s bills are usually claimed under', () => {
  it('is the one relief its confirmed claims of the year are under', () => {
    expect(habitsOf([past(), past()], 2026, claimable)).toEqual([lifestyle])
    expect(habitsOf([], 2026, claimable)).toEqual([])
  })

  it('falls back on last year only when this year has none, and never looks further back', () => {
    expect(habitsOf([past({ year: 2025 })], 2026, claimable)).toEqual([lifestyle])
    expect(habitsOf([past({ year: 2024 })], 2026, claimable)).toEqual([])
    // This year's claims decide, whatever last year's were under.
    expect(habitsOf([past({ year: 2025, code: 'MEDICAL_DENTAL' }), past()], 2026, claimable)).toEqual([lifestyle])
    expect(habitsOf([past({ year: 2025 }), past(), past({ code: 'MEDICAL_DENTAL' })], 2026, claimable)).toEqual([])
  })

  it('is nothing when the claims are under two reliefs, or for different people', () => {
    expect(habitsOf([past(), past({ code: 'MEDICAL_DENTAL' })], 2026, claimable)).toEqual([])
    expect(habitsOf([past({ code: 'MEDICAL_DENTAL', claimant: 'self' }), past({ code: 'MEDICAL_DENTAL', claimant: 'spouse' })], 2026, claimable)).toEqual([])
    expect(habitsOf([past({ claimant: 'child', childId: 'a' }), past({ claimant: 'child', childId: 'b' })], 2026, claimable)).toEqual([])
    expect(habitsOf([past({ claimant: 'child', childId: 'a' }), past({ claimant: 'child', childId: 'a' })], 2026, claimable)).toEqual([{ ...lifestyle, claimant: 'child', childId: 'a' }])
  })

  it('is nothing for insurance split by premium, or a relief that cannot be claimed this year', () => {
    for (const code of BY_PREMIUM) expect(habitsOf([past({ code })], 2026, claimable)).toEqual([])
    expect(habitsOf([past({ year: 2025, code: 'GONE' })], 2026, claimable)).toEqual([])
    expect(habitsOf([past()], 2026, [])).toEqual([])
  })

  it('keeps each issuer apart', () => {
    expect(habitsOf([past(), past({ issuer: gym.key, code: 'MEDICAL_DENTAL' }), past({ issuer: 'shop' }), past({ issuer: 'shop', code: 'MEDICAL_DENTAL' })], 2026, claimable))
      .toEqual([lifestyle, { ...lifestyle, issuer: gym.key, code: 'MEDICAL_DENTAL' }])
  })
})

describe('the offer to claim repeat bills together', () => {
  const habits = [lifestyle, { ...lifestyle, issuer: gym.key }]

  it('gathers the waiting receipts of one issuer, with what they add up to', () => {
    const bills = [bill(), bill(), bill({ totalSen: RM(30.5) })]
    expect(repeatOffer(bills, [lifestyle])).toEqual({ issuer: telco, habit: lifestyle, documentIds: bills.map(b => b.id), totalSen: RM(80.5), noTotal: 0, otherYear: 0, noDate: 0 })
  })

  it('is not made without a habit, an issuer, or a receipt that waits for a relief', () => {
    expect(repeatOffer([bill()], [])).toBeNull()
    expect(repeatOffer([bill({ issuer: null })], habits)).toBeNull()
    expect(repeatOffer([bill({ issuer: { key: 'shop', name: 'Shop' } })], habits)).toBeNull()
    for (const role of ['claimed', 'toConfirm', 'unsorted', 'other', 'damaged', 'payslip', 'taxPayment'] as const) expect(repeatOffer([bill({ role })], habits)).toBeNull()
    expect(repeatOffer([], habits)).toBeNull()
  })

  it('leaves possible duplicates out of the group and the count', () => {
    const [a, b, c] = [bill({ id: 'a', duplicateOf: ['b'] }), bill({ id: 'b', duplicateOf: ['a'] }), bill({ id: 'c' })]
    expect(repeatOffer([a, b, c], habits)).toMatchObject({ documentIds: ['c'], totalSen: RM(25) })
    expect(repeatOffer([a, b], habits)).toBeNull()
  })

  it('counts apart the receipts with no total, and is not made when none has one', () => {
    expect(repeatOffer([bill({ id: 'x' }), bill({ totalSen: null }), bill({ totalSen: 0 })], habits)).toMatchObject({ documentIds: ['x'], totalSen: RM(25), noTotal: 2 })
    expect(repeatOffer([bill({ totalSen: null }), bill({ totalSen: 0 })], habits)).toBeNull()
  })

  it('leaves out a receipt dated in another year than the one it is filed under, or with no date, and counts each apart', () => {
    const [good, lastYear, nextYear, undated] = [bill({ id: 'good' }), bill({ documentDate: '2025-12-28' }), bill({ documentDate: '2027-01-02' }), bill({ documentDate: null })]
    expect(repeatOffer([good, lastYear, nextYear, undated], habits)).toMatchObject({ documentIds: ['good'], totalSen: RM(25), otherYear: 2, noDate: 1, noTotal: 0 })
    // The date is looked at before the total: a bill of another year is not this year's to add a total to.
    expect(repeatOffer([good, bill({ documentDate: '2025-12-28', totalSen: null })], habits)).toMatchObject({ otherYear: 1, noTotal: 0 })
    // The year it is filed under decides, not the year on screen.
    expect(repeatOffer([bill({ id: 'filed', year: 2025, documentDate: '2025-12-28' })], habits)).toMatchObject({ documentIds: ['filed'], otherYear: 0 })
    expect(repeatOffer([lastYear, undated], habits)).toBeNull()
  })

  it('is for one issuer at a time: the one with the most waiting, then the most money', () => {
    const two = [bill({ issuer: gym, totalSen: RM(100) }), bill(), bill()]
    expect(repeatOffer(two, habits)?.issuer).toEqual(telco)
    expect(repeatOffer([bill(), bill({ issuer: gym, totalSen: RM(100) })], habits)?.issuer).toEqual(gym)
    // Once the first is handled, the next one shows.
    expect(repeatOffer(two.map(b => b.issuer === telco ? { ...b, role: 'claimed' as const } : b), habits)?.issuer).toEqual(gym)
  })

  it('gives one receipt its hint, unless it may be kept twice or is already used', () => {
    expect(habitFor(bill(), habits)).toEqual(lifestyle)
    expect(habitFor(bill({ totalSen: null }), habits)).toEqual(lifestyle)
    expect(habitFor(bill({ duplicateOf: ['x'] }), habits)).toBeNull()
    expect(habitFor(bill({ role: 'claimed' }), habits)).toBeNull()
    expect(habitFor(bill({ issuer: null }), habits)).toBeNull()
  })
})

describe('a relief that is already at its limit', () => {
  const relief = (code: string, over: Partial<Parameters<typeof reliefFull>[0][number]> = {}) => ({ code, status: 'eligible' as const, capSen: RM(2500) as number | null, leftSen: RM(100), children: [], ...over })

  it('has a limit and nothing left under it, here or above', () => {
    expect(reliefFull([relief('LIFESTYLE', { leftSen: 0 })], 'LIFESTYLE')).toBe(true)
    expect(reliefFull([relief('LIFESTYLE')], 'LIFESTYLE')).toBe(false)
    expect(reliefFull([relief('GROUP', { leftSen: 0, children: [relief('INSIDE', { capSen: null, leftSen: 0 })] })], 'INSIDE')).toBe(true)
    expect(reliefFull([relief('GROUP', { children: [relief('INSIDE', { leftSen: RM(5) })] })], 'INSIDE')).toBe(false)
  })

  it('is not said of a relief with no limit, one that is not for the person, or one that is not there', () => {
    expect(reliefFull([relief('OPEN', { capSen: null, leftSen: 0 })], 'OPEN')).toBe(false)
    expect(reliefFull([relief('LIFESTYLE', { status: 'notEligible', leftSen: 0 })], 'LIFESTYLE')).toBe(false)
    expect(reliefFull([relief('LIFESTYLE', { status: 'needsInfo', capSen: null, leftSen: 0 })], 'LIFESTYLE')).toBe(false)
    expect(reliefFull([], 'ZAKAT')).toBe(false)
  })
})

describe('what the offer says', () => {
  const offer = (count: number, noTotal = 0, otherYear = 0, noDate = 0) => ({ issuer: telco, habit: { ...lifestyle, name: 'Lifestyle' }, documentIds: Array.from({ length: count }, (_, i) => `d${i}`), totalSen: RM(25) * count, noTotal, otherYear, noDate })

  it('names the issuer, the relief and the amount on one button', () => {
    expect(repeatLines(offer(5), false)).toEqual({ title: '5 more bills from Telco Mobile. Your others are under Lifestyle.', notes: [], button: 'Claim all 5 under Lifestyle (RM 125)', full: false })
    expect(repeatLines(offer(1), false)).toMatchObject({ title: '1 more bill from Telco Mobile. Your others are under Lifestyle.', button: 'Claim it under Lifestyle (RM 25)' })
  })

  it('says when the relief is already at its limit, and when some have no total', () => {
    expect(repeatLines(offer(2, 1), true)).toMatchObject({
      notes: ['Lifestyle is already at its limit, so these will not lower your tax.', '1 other has no total yet. Open it to add one.'], full: true,
    })
    expect(repeatLines(offer(2, 3), false).notes).toEqual(['3 others have no total yet. Open each to add one.'])
  })

  it('says when bills are left out because of their date, and what to do about them', () => {
    expect(repeatLines(offer(2, 0, 1), false).notes).toEqual(['1 other is dated in another year, so it is left out. Open it to check its date and its tax year.'])
    expect(repeatLines(offer(2, 0, 3, 2), false).notes).toEqual([
      '3 others are dated in another year, so they are left out. Open each to check its date and its tax year.',
      '2 others have no date, so they are left out. Open each to add one.',
    ])
    expect(repeatLines(offer(2, 0, 0, 1), false).notes).toEqual(['1 other has no date, so it is left out. Open it to add one.'])
  })

  it('says what was claimed and names what was left out', () => {
    const named = (id: string): string => ({ a: 'Telco Mobile, 12 Mar 2026' }[id] ?? 'A document')
    expect(repeatDone({ name: 'Lifestyle', created: [{ claimId: '1', documentId: 'x' }, { claimId: '2', documentId: 'y' }], skipped: [] }, named)).toEqual({ title: '2 claims added under Lifestyle', description: undefined })
    expect(repeatDone({ name: 'Lifestyle', created: [{ claimId: '1', documentId: 'x' }], skipped: [{ documentId: 'a', reason: 'It has no total.' }] }, named))
      .toEqual({ title: '1 claim added under Lifestyle', description: 'Not claimed: Telco Mobile, 12 Mar 2026. It has no total.' })
    expect(repeatDone({ name: 'Lifestyle', created: [], skipped: [{ documentId: 'a', reason: 'It has no total.' }] }, named).title).toBe('Nothing was claimed')
  })
})

describe('what Home says is waiting in Records', () => {
  const item = (role: RecordRole, duplicateOf: string[] = []) => ({ role, duplicateOf })

  it('gives each document the one thing it asks for, a possible duplicate first', () => {
    expect([item('unusedReceipt'), item('unsorted'), item('toConfirm'), item('damaged'), item('claimed'), item('payslip')].map(askOf)).toEqual(['unusedReceipt', 'unsorted', 'toConfirm', 'damaged', null, null])
    expect([item('unusedReceipt', ['x']), item('claimed', ['x']), item('payslip', ['x']), item('damaged', ['x'])].map(askOf)).toEqual(['duplicate', 'duplicate', 'duplicate', 'damaged'])
  })

  it('counts receipts with no relief and possible duplicates, each document once', () => {
    expect(waitingCounts([item('unusedReceipt'), item('unusedReceipt'), item('unusedReceipt', ['x']), item('claimed', ['y']), item('claimed'), item('toConfirm')])).toEqual({ noRelief: 2, duplicates: 2 })
    expect(waitingCounts([])).toEqual({ noRelief: 0, duplicates: 0 })
  })

  it('leaves out what Home already lists as a document to sort', () => {
    expect(waitingCounts([item('unsorted', ['x']), item('unsorted'), item('damaged', ['x'])])).toEqual({ noRelief: 0, duplicates: 0 })
  })

  it('says it in one line, and nothing when there is nothing', () => {
    expect(waitingLine({ noRelief: 3, duplicates: 2 })).toBe('3 receipts have no relief yet, and 2 documents may be copies of the same bill')
    expect(waitingLine({ noRelief: 1, duplicates: 0 })).toBe('1 receipt has no relief yet')
    expect(waitingLine({ noRelief: 0, duplicates: 2 })).toBe('2 documents may be copies of the same bill')
    expect(waitingLine({ noRelief: 0, duplicates: 1 })).toBe('1 document may be a copy of another')
    expect(waitingLine({ noRelief: 0, duplicates: 0 })).toBeNull()
  })
})

describe('with the records', () => {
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
  /** A receipt from the telco for a month, sorted and waiting for a relief. */
  async function receipt(seed: string, patch: DocumentPatch = {}, year = 2026): Promise<string> {
    const { id } = await saveDocument(db, vault, { personId: person, year, fileName: `${seed}.png`, bytes: png(seed) })
    await updateDocument(db, vault, id, { kind: 'receipt', vendor: 'Telco Mobile Sdn Bhd', totalSen: RM(25), ...patch })
    return id
  }
  const month = (m: number, year = 2026): string => `${year}-${String(m).padStart(2, '0')}-12`
  const claimed = async (seed: string, patch: DocumentPatch = {}, code = 'LIFESTYLE', year = 2026, who: Partial<Parameters<typeof addClaim>[1]> = {}) => {
    const id = await receipt(seed, patch, year)
    return addClaim(db, { personId: person, year, code, amountSen: RM(25), claimant: 'self', status: 'confirmed', documentIds: [id], ...who })
  }
  const offer = async () => repeatOffer(await listDocuments(db, vault, { personId: person, year: 2026 }), await repeatHabits(db, person, 2026))
  const state = async () => ({
    claims: await db.select().from(claims).orderBy(claims.id),
    links: (await db.select({ documentId: documentLinks.documentId, claimId: documentLinks.claimId }).from(documentLinks)).sort((x, y) => `${x.documentId}${x.claimId}` < `${y.documentId}${y.claimId}` ? -1 : 1),
    documents: await db.select().from(documents).orderBy(documents.id),
  })

  it('offers the waiting bills of an issuer whose confirmed claims are all under one relief', async () => {
    await claimed('jan', { documentDate: month(1) })
    const waiting = [await receipt('feb', { documentDate: month(2), vendor: 'TELCO MOBILE SDN. BHD. (12345-A)' }), await receipt('mar', { documentDate: month(3) })]
    expect(await repeatHabits(db, person, 2026)).toEqual([{ issuer: 'telco mobile', code: 'LIFESTYLE', name: 'Lifestyle', claimant: 'self', childId: null }])
    const made = await offer()
    expect(made).toMatchObject({ issuer: { key: 'telco mobile' }, totalSen: RM(50), noTotal: 0 })
    expect([...made!.documentIds].sort()).toEqual([...waiting].sort())
  })

  it('does not copy a spouse answer into a single year', async () => {
    await savePersonYear(db, person, 2025, { maritalStatus: 'married' })
    await claimed('dec', { documentDate: month(12, 2025) }, 'LIFESTYLE', 2025, { claimant: 'spouse' })
    await receipt('jan', { documentDate: month(1) })
    expect(await offer()).toBeNull()
  })

  it('goes by last year’s claims when this year has none yet', async () => {
    await claimed('dec', { documentDate: month(12, 2025) }, 'LIFESTYLE', 2025)
    await receipt('jan', { documentDate: month(1) })
    expect((await offer())?.habit.code).toBe('LIFESTYLE')
  })

  it('does not offer when the claims are only suggested, under two reliefs, for different people, in the bin, or under a relief switched off', async () => {
    await receipt('feb', { documentDate: month(2) })
    const suggested = await claimed('jan', { documentDate: month(1) }, 'LIFESTYLE', 2026, { status: 'suggested' })
    expect(await offer()).toBeNull()
    await db.update(claims).set({ status: 'confirmed' })
    expect(await offer()).not.toBeNull()

    await claimed('mar', { documentDate: month(3) }, 'LIFESTYLE_SPORTS')
    expect(await offer()).toBeNull()
    await db.delete(claims)

    await claimed('apr', { documentDate: month(4) })
    const forSpouse = await claimed('may', { documentDate: month(5) })
    expect(await offer()).not.toBeNull()
    await db.update(claims).set({ claimant: 'spouse' }).where(eqId(forSpouse.id))
    expect(await offer()).toBeNull()
    await db.delete(claims)

    const kept = await claimed('jun', { documentDate: month(6) })
    expect(await offer()).not.toBeNull()
    await saveChange(db, 2026, { action: 'off', target: 'LIFESTYLE' })
    expect(await repeatHabits(db, person, 2026)).toEqual([])
    expect(suggested.id).not.toBe(kept.id)
  })

  it('does not offer for insurance, which is split by premium', async () => {
    await claimed('jan', { documentDate: month(1), vendor: 'Insurer Berhad' }, 'LIFE_INSURANCE')
    await receipt('feb', { documentDate: month(2), vendor: 'Insurer Berhad' })
    expect(await repeatHabits(db, person, 2026)).toEqual([])
  })

  it('claims each bill for its own total, the same person, with the bill attached, and counts at once', async () => {
    const child = await addChild(db, { name: 'Mei', birthDate: '2015-01-01', claimedBy: person })
    await claimed('jan', { documentDate: month(1) }, 'LIFESTYLE', 2026, { claimant: 'child', childId: child.id })
    const [feb, mar] = [await receipt('feb', { documentDate: month(2) }), await receipt('mar', { documentDate: month(3), totalSen: RM(31.5) })]
    const done = await claimRepeats(db, { personId: person, year: 2026, issuer: 'telco mobile', documentIds: [feb, mar] })
    expect(done).toMatchObject({ code: 'LIFESTYLE', name: 'Lifestyle', skipped: [] })
    expect(done.created.map(c => c.documentId).sort()).toEqual([feb, mar].sort())
    const made = await db.select().from(claims)
    expect(made.filter(c => done.created.some(d => d.claimId === c.id)).map(c => ({ code: c.code, sen: c.amountSen, status: c.status, claimant: c.claimant, childId: c.childId, year: c.year })).sort((a, b) => a.sen - b.sen))
      .toEqual([RM(25), RM(31.5)].map(sen => ({ code: 'LIFESTYLE', sen, status: 'confirmed', claimant: 'child', childId: child.id, year: 2026 })))
    const listed = await listDocuments(db, vault, { personId: person, year: 2026 })
    expect(listed.map(d => d.role)).toEqual(['claimed', 'claimed', 'claimed'])
    expect(await offer()).toBeNull()
  })

  it('still claims past the limit of the relief, as adding a claim by hand does', async () => {
    await claimed('jan', { documentDate: month(1), totalSen: RM(3000) }, 'LIFESTYLE', 2026, { amountSen: RM(3000) })
    const feb = await receipt('feb', { documentDate: month(2) })
    const before = await yearView(db, person, 2026, '2026-12-25')
    expect(reliefFull(before.confirmed.reliefs, 'LIFESTYLE')).toBe(true)
    const done = await claimRepeats(db, { personId: person, year: 2026, issuer: 'telco mobile', documentIds: [feb] })
    expect(done.created).toHaveLength(1)
    const after = await yearView(db, person, 2026, '2026-12-25')
    expect(after.claims).toHaveLength(2)
    expect(after.confirmed.reliefSen).toBe(before.confirmed.reliefSen)
  })

  it('skips and names what cannot be claimed, and claims the rest', async () => {
    await claimed('jan', { documentDate: month(1) })
    const good = await receipt('feb', { documentDate: month(2) })
    const blank = await receipt('mar', { documentDate: month(3), totalSen: null })
    const zero = await receipt('apr', { documentDate: month(4), totalSen: 0 })
    const moved = await receipt('may', { documentDate: month(5) })
    await updateDocument(db, vault, moved, { year: 2025 })
    const used = await receipt('jun', { documentDate: month(6) })
    await addClaim(db, { personId: person, year: 2026, code: 'LIFESTYLE', amountSen: RM(25), claimant: 'self', status: 'suggested', documentIds: [used] })
    const twin = [await receipt('jul', { documentDate: month(7) }), await receipt('jul again', { documentDate: month(7) })]
    const elsewhere = await receipt('aug', { documentDate: month(8), vendor: 'Gym' })
    const done = await claimRepeats(db, { personId: person, year: 2026, issuer: 'telco mobile', documentIds: [good, blank, zero, moved, used, ...twin, elsewhere, good] })
    expect(done.created.map(c => c.documentId)).toEqual([good])
    expect(Object.fromEntries(done.skipped.map(s => [s.documentId, s.reason]))).toEqual({
      [blank]: 'It has no total.', [zero]: 'It has no total.', [moved]: 'It is no longer in your 2026 records.', [used]: 'It no longer waits for a relief.',
      [twin[0]!]: 'It may be kept twice.', [twin[1]!]: 'It may be kept twice.', [elsewhere]: 'It no longer waits for a relief.',
    })
    expect(await db.select().from(claims)).toHaveLength(3)
  })

  it('does not claim a bill dated in another year than it is filed under, or one with no date', async () => {
    await claimed('jan', { documentDate: month(1) })
    const good = await receipt('feb', { documentDate: month(2) })
    // A December bill typed into this year, and one nobody could read a date on.
    const lastYear = await receipt('dec', { documentDate: month(12, 2025) })
    const undated = await receipt('blank')
    expect(await offer()).toMatchObject({ documentIds: [good], totalSen: RM(25), otherYear: 1, noDate: 1 })
    // Even when a page that still listed them asks for them.
    const done = await claimRepeats(db, { personId: person, year: 2026, issuer: 'telco mobile', documentIds: [good, lastYear, undated] })
    expect(done.created.map(c => c.documentId)).toEqual([good])
    expect(Object.fromEntries(done.skipped.map(s => [s.documentId, s.reason]))).toEqual({ [lastYear]: 'It is dated 2025, not 2026.', [undated]: 'It has no date.' })
    expect((await yearView(db, person, 2026, '2026-12-25')).claims).toHaveLength(2)
  })

  it('refuses when the issuer no longer has one relief, and for someone else’s records', async () => {
    await claimed('jan', { documentDate: month(1) })
    const feb = await receipt('feb', { documentDate: month(2) })
    await saveChange(db, 2026, { action: 'off', target: 'LIFESTYLE' })
    const before = await state()
    await expect(claimRepeats(db, { personId: person, year: 2026, issuer: 'telco mobile', documentIds: [feb] })).rejects.toMatchObject({ statusCode: 409 })
    const spouse = (await addTaxpayer(db, { name: 'Badrul', birthDate: '1990-05-01', gender: 'male' })).id
    await expect(claimRepeats(db, { personId: spouse, year: 2026, issuer: 'telco mobile', documentIds: [feb] })).rejects.toMatchObject({ statusCode: 409 })
    expect(await state()).toEqual(before)
  })

  it('undoes exactly the claims it made, and nothing else', async () => {
    await claimed('jan', { documentDate: month(1) })
    const ids = [await receipt('feb', { documentDate: month(2) }), await receipt('mar', { documentDate: month(3) })]
    const before = await state()
    const listedBefore = await listDocuments(db, vault, { personId: person, year: 2026 })
    const done = await claimRepeats(db, { personId: person, year: 2026, issuer: 'telco mobile', documentIds: ids })
    expect(done.created).toHaveLength(2)
    // Someone else's claim, and one made since, are not its to remove.
    const spouse = (await addTaxpayer(db, { name: 'Badrul', birthDate: '1990-05-01', gender: 'male' })).id
    const theirs = await addClaim(db, { personId: spouse, year: 2026, code: 'LIFESTYLE', amountSen: RM(9), claimant: 'self', status: 'confirmed' })
    await undoRepeats(db, person, [...done.created.map(c => c.claimId), theirs.id])
    expect((await db.select().from(claims)).map(c => c.id)).toContain(theirs.id)
    await db.delete(claims).where(eqId(theirs.id))
    expect(await state()).toEqual(before)
    expect(await listDocuments(db, vault, { personId: person, year: 2026 })).toEqual(listedBefore)
    expect((await offer())?.documentIds).toHaveLength(2)
    // Twice changes nothing more.
    await undoRepeats(db, person, done.created.map(c => c.claimId))
    expect(await state()).toEqual(before)
  })

  it('tells Home what Records has waiting, with the numbers Records shows', async () => {
    expect((await yearView(db, person, 2026, '2026-12-25')).recordsWaiting).toEqual({ noRelief: 0, duplicates: 0 })
    await claimed('jan', { documentDate: month(1) })
    await receipt('feb', { documentDate: month(2) })
    await receipt('mar', { documentDate: month(3) })
    await receipt('apr', { documentDate: month(4) })
    await receipt('apr again', { documentDate: month(4) })
    await saveDocument(db, vault, { personId: person, year: 2026, fileName: 'new.png', bytes: png('new') })
    await receipt('last year', { documentDate: month(2, 2025) }, 2025)
    const listed = await listDocuments(db, vault, { personId: person, year: 2026 })
    const view = await yearView(db, person, 2026, '2026-12-25')
    expect(view.recordsWaiting).toEqual({ noRelief: 2, duplicates: 2 })
    expect(view.recordsWaiting).toEqual(waitingCounts(listed))
    expect(listed.map(d => recordLine(d).badge).filter(b => b === 'No relief yet' || b === 'Possible duplicate').sort()).toEqual(['No relief yet', 'No relief yet', 'Possible duplicate', 'Possible duplicate'])
    expect(view.unsorted).toHaveLength(1)
  })
})
