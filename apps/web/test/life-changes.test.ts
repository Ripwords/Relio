import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { repeatLines } from '../app/utils/records'
import { couldBeLine } from '../app/utils/suggestions'
import type { Db } from '../db/client'
import { claims } from '../db/schema'
import type { AskModel } from '../server/lib/ask-model'
import { chatTools } from '../server/services/chat-tools'
import { addClaim, confirmClaim, confirmMany, keepWho, stampKnownAnswers, undoConfirmed, undoKeptWho, updateClaim } from '../server/services/claims'
import { listDocuments, saveDocument, updateDocument, type DocumentPatch, type Vault } from '../server/services/documents'
import { addChild, addTaxpayer, savePersonYear } from '../server/services/people'
import { claimRepeats, repeatHabits } from '../server/services/repeat-bills'
import { yearView } from '../server/services/year'
import { answerKeys, covers, newlyPossible, resolveClaimant, standing, type ClaimHousehold } from '../shared/claimants'
import { habitsOf, repeatOffer, type PastClaim } from '../shared/repeat-bills'
import { usualWho, type UsualAmount } from '../shared/suggestions'
import { RM, emptyTables, testDb } from './db'

const family = ['self', 'spouse', 'child'] as const
const kid = (id: string) => ({ id, name: id, birthDate: '2020-05-01', education: null, isDisabled: false, isMarried: false, incomeExceedsRelief: false, shares: {} })
const single: ClaimHousehold = { maritalStatus: 'single', children: [] }
const married: ClaimHousehold = { maritalStatus: 'married', children: [] }

describe('what an earlier answer says about a later household', () => {
  it('names every answer a claim can have, each child by itself', () => {
    expect(answerKeys(family, single)).toEqual(['self'])
    expect(answerKeys(family, married)).toEqual(['self', 'spouse'])
    expect(answerKeys(family, { maritalStatus: 'married', children: [kid('a'), kid('b')] })).toEqual(['self', 'spouse', 'child:a', 'child:b'])
    expect(answerKeys(null, married)).toEqual(['self'])
    expect(answerKeys(['child'], single)).toEqual([])
  })

  it('counts an answer only when everyone possible now was possible when it was given', () => {
    expect(covers(['self'], ['self'])).toBe(true)
    expect(covers(['self', 'spouse', 'child:a'], ['self', 'spouse'])).toBe(true)
    expect(covers(['self'], ['self', 'spouse'])).toBe(false)
    expect(covers(['self', 'child:a'], ['self', 'child:a', 'child:b'])).toBe(false)
    // Nothing is known of an answer with no record of what it was chosen from.
    expect(covers(null, ['self'])).toBe(false)
  })

  it('does not take “Me” from claims made when nobody else was possible', () => {
    const telco = ['Telco Mobile']
    const past = (among: string[] | null, over: Partial<UsualAmount> = {}): UsualAmount => ({ issuer: 'telco mobile', code: 'LIFESTYLE', amountSen: RM(25), claimant: 'self', childId: null, among, ...over })
    const now = ['self', 'spouse']
    expect(usualWho([past(['self']), past(['self'])], telco, 'LIFESTYLE', now)).toBeNull()
    expect(usualWho([past(null)], telco, 'LIFESTYLE', now)).toBeNull()
    // One answer given since is enough, and the older ones say nothing either way.
    expect(usualWho([past(['self']), past(now)], telco, 'LIFESTYLE', now)).toEqual({ claimant: 'self', childId: null })
    expect(usualWho([past(['self']), past(now, { claimant: 'spouse' })], telco, 'LIFESTYLE', now)).toEqual({ claimant: 'spouse', childId: null })
    expect(usualWho([past(now), past(now, { claimant: 'spouse' })], telco, 'LIFESTYLE', now)).toBeNull()
    // A wider household back then covers a narrower one now.
    expect(usualWho([past(['self', 'spouse', 'child:a'])], telco, 'LIFESTYLE', now)).toEqual({ claimant: 'self', childId: null })
  })

  it('does not go by an answer that is no longer possible, such as a spouse after a divorce', () => {
    const telco = ['Telco Mobile']
    const past = (claimant: 'self' | 'spouse' | 'child', childId: string | null = null): UsualAmount => ({ issuer: 'telco mobile', code: 'LIFESTYLE', amountSen: RM(25), claimant, childId, among: ['self', 'spouse', 'child:a'] })
    // Alone again: the bills that were for the spouse say nothing, so one answer since is followed and not asked about every time.
    expect(usualWho([past('spouse'), past('spouse')], telco, 'LIFESTYLE', ['self', 'child:a'])).toBeNull()
    expect(usualWho([past('spouse'), past('spouse'), past('self')], telco, 'LIFESTYLE', ['self', 'child:a'])).toEqual({ claimant: 'self', childId: null })
    // A child who is no longer in the household is no answer either.
    expect(usualWho([past('child', 'a'), past('self')], telco, 'LIFESTYLE', ['self', 'spouse'])).toEqual({ claimant: 'self', childId: null })
  })

  it('takes the child an issuer’s bills were for when the relief is only for a child and there are two', () => {
    const two: ClaimHousehold = { maritalStatus: 'married', children: [kid('a'), kid('b')] }
    expect(resolveClaimant(['child'], two, { claimant: null }, { claimant: 'child', childId: 'b' })).toMatchObject({ claimant: 'child', childId: 'b', claimantProblem: null })
    // With nothing to go by it is asked, and a child who is not there is not taken.
    expect(resolveClaimant(['child'], two, { claimant: null }, null)).toMatchObject({ claimant: 'child', childId: null })
    expect(resolveClaimant(['child'], two, { claimant: null }, { claimant: 'child', childId: 'gone' })).toMatchObject({ claimant: 'child', childId: null })
    // An answer that was given stays.
    expect(resolveClaimant(['child'], two, { claimant: 'child', childId: 'a' }, { claimant: 'child', childId: 'b' })).toMatchObject({ childId: 'a' })
  })

  it('says who a repeat bill is claimed for when it is not the person themselves', () => {
    const offer = (claimant: 'self' | 'spouse' | 'child' | 'parent', childId: string | null = null) => ({
      issuer: { key: 'fitlah', name: 'FitLah' }, habit: { issuer: 'fitlah', code: 'LIFESTYLE_SPORTS', claimant, childId, name: 'Sports and gym' },
      documentIds: ['d1', 'd2'], totalSen: RM(300), noTotal: 0, otherYear: 0, noDate: 0,
    })
    const children = [{ id: 'a', name: 'Sofia' }]
    expect(repeatLines(offer('self'), false, children).title).toBe('2 more bills from FitLah. Your others are under Sports and gym.')
    expect(repeatLines(offer('spouse'), false, children).title).toBe('2 more bills from FitLah. Your others are under Sports and gym, for your spouse.')
    expect(repeatLines(offer('child', 'a'), false, children).title).toBe('2 more bills from FitLah. Your others are under Sports and gym, for Sofia.')
    expect(repeatLines(offer('parent'), false, children).title).toBe('2 more bills from FitLah. Your others are under Sports and gym, for your parent.')
    expect(repeatLines(offer('spouse'), false, children).button).toBe('Claim all 2 under Sports and gym (RM 300)')
  })

  it('keeps the relief of a repeat bill and drops who it was for', () => {
    const past = (among: string[] | null, over: Partial<PastClaim> = {}): PastClaim => ({ issuer: 'telco mobile', year: 2026, code: 'LIFESTYLE', claimant: 'self', childId: null, among, ...over })
    const counts = (p: PastClaim): boolean => covers(p.among, ['self', 'spouse'])
    expect(habitsOf([past(['self'])], 2026, ['LIFESTYLE'], counts)).toEqual([{ issuer: 'telco mobile', code: 'LIFESTYLE', claimant: null, childId: null }])
    expect(habitsOf([past(['self']), past(['self', 'spouse'], { claimant: 'spouse' })], 2026, ['LIFESTYLE'], counts)).toEqual([{ issuer: 'telco mobile', code: 'LIFESTYLE', claimant: 'spouse', childId: null }])
    expect(habitsOf([past(['self', 'spouse']), past(['self', 'spouse'], { claimant: 'spouse' })], 2026, ['LIFESTYLE'], counts)).toEqual([])
    // One press cannot ask, so it is not offered.
    const bill = { id: 'b', role: 'unusedReceipt' as const, issuer: { key: 'telco mobile', name: 'Telco Mobile' }, totalSen: RM(25), duplicateOf: [], year: 2026, documentDate: '2026-02-01' }
    expect(repeatOffer([bill], habitsOf([past(['self'])], 2026, ['LIFESTYLE'], counts))).toBeNull()
    expect(repeatOffer([bill], habitsOf([past(['self', 'spouse'])], 2026, ['LIFESTYLE'], counts))).not.toBeNull()
  })

  it('asks a suggested claim again when someone became possible after its answer', () => {
    const saved = { status: 'suggested' as const, claimant: 'self' as const, childId: null }
    expect(standing(family, married, { ...saved, answeredAmong: ['self'] })).toMatchObject({ claimant: null, childId: null })
    expect(standing(family, married, { ...saved, answeredAmong: null })).toMatchObject({ claimant: null })
    expect(standing(family, married, { ...saved, answeredAmong: ['self', 'spouse'] })).toMatchObject({ claimant: 'self' })
    expect(standing(family, single, { ...saved, answeredAmong: null })).toMatchObject({ claimant: 'self' })
    // What counts already is never taken back.
    expect(standing(family, married, { ...saved, status: 'confirmed', answeredAmong: ['self'] })).toMatchObject({ claimant: 'self' })
  })

  it('sees a spouse or a first child become possible, and not a second child', () => {
    expect(newlyPossible(['self'], ['self', 'spouse'])).toEqual(['spouse'])
    expect(newlyPossible(['self'], ['self', 'spouse', 'child:a'])).toEqual(['spouse', 'child'])
    expect(newlyPossible(['self', 'spouse'], ['self', 'spouse', 'child:a'])).toEqual(['child'])
    expect(newlyPossible(['self', 'child:a'], ['self', 'child:a', 'child:b'])).toEqual([])
    expect(newlyPossible(['self', 'spouse'], ['self'])).toEqual([])
    expect(newlyPossible(null, ['self', 'spouse'])).toEqual([])
  })

  it('says it in one line', () => {
    expect(couldBeLine(3, ['spouse'])).toBe('3 claims could be for your spouse')
    expect(couldBeLine(1, ['child'])).toBe('1 claim could be for your child')
    expect(couldBeLine(12, ['spouse', 'child'])).toBe('12 claims could be for your spouse or child')
  })
})

describe('when the household grows', () => {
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

  const facts = { selfIsDisabled: false, isCitizen: true }
  const marry = (year: number) => savePersonYear(db, person, year, { maritalStatus: 'married', facts })
  const png = (seed: string): Buffer => Buffer.concat([Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]), Buffer.from(seed)])
  let n = 0
  /** A receipt from the clinic, each dated another day so that none looks like a copy of another. */
  async function receipt(year: number, patch: DocumentPatch = {}): Promise<string> {
    n++
    const { id } = await saveDocument(db, vault, { personId: person, year, fileName: `r${n}.png`, bytes: png(`seed ${n}`) })
    await updateDocument(db, vault, id, { kind: 'receipt', vendor: 'Klinik Gigi Contoh', totalSen: RM(80), documentDate: `${year}-${String(n % 12 + 1).padStart(2, '0')}-${String(n % 27 + 1).padStart(2, '0')}`, ...patch })
    return id
  }
  type Extra = Partial<Parameters<typeof addClaim>[1]>
  const dental = async (status: 'suggested' | 'confirmed', year = 2026, extra: Extra = {}) =>
    addClaim(db, { personId: person, year, code: 'MEDICAL_DENTAL', amountSen: RM(80), claimant: null, status, documentIds: [await receipt(year)], ...extra })
  const row = async (id: string) => (await db.select().from(claims).where(eq(claims.id, id)))[0]
  const view = (year = 2026) => yearView(db, person, year, `${year}-12-25`)
  const suggestion = async (id: string, year = 2026) => (await view(year)).suggestions.find(s => s.id === id)
  const answer = (id: string, claimant: 'self' | 'spouse' | 'child', childId: string | null = null) => updateClaim(db, id, { claimant, childId })

  it('asks who a bill was for in the first married year, though every earlier one from that issuer was “Me”', async () => {
    await dental('confirmed')
    await dental('confirmed')
    // Still single: one possible answer, so nothing is asked.
    const before = await dental('suggested')
    expect(await suggestion(before.id)).toMatchObject({ group: 'right', hold: null, ticked: true })
    await marry(2027)
    const first = await dental('suggested', 2027)
    expect(await suggestion(first.id, 2027)).toMatchObject({ group: 'check', hold: 'who', ticked: false, reasons: ['Needs who it was for'] })
    expect((await suggestion(first.id, 2027))?.answers.map(a => a.claimant)).toEqual(['self', 'spouse'])
    expect((await confirmMany(db, person, [first.id])).left).toEqual([expect.objectContaining({ id: first.id, reason: 'who' })])
    await expect(confirmClaim(db, first.id)).rejects.toMatchObject({ statusCode: 409 })
    // 2026 is as it was.
    expect(await suggestion(before.id)).toMatchObject({ group: 'right', ticked: true })

    // Answered once in the new household, and the next one is taken for the same person.
    await answer(first.id, 'self')
    await confirmClaim(db, first.id)
    const next = await dental('suggested', 2027)
    expect(await suggestion(next.id, 2027)).toMatchObject({ group: 'right', hold: null, ticked: true })
    expect((await view(2027)).claims.find(c => c.id === next.id)).toMatchObject({ claimant: 'self' })
  })

  it('asks once when the year’s status becomes married after claims were confirmed in it', async () => {
    await dental('confirmed')
    await marry(2026)
    const first = await dental('suggested')
    expect(await suggestion(first.id)).toMatchObject({ group: 'check', hold: 'who', ticked: false })
    await answer(first.id, 'spouse')
    expect((await confirmMany(db, person, [first.id])).confirmed).toHaveLength(1)
    const next = await dental('suggested')
    expect(await suggestion(next.id)).toMatchObject({ group: 'right', ticked: true })
    expect((await view()).claims.find(c => c.id === next.id)).toMatchObject({ claimant: 'spouse' })
  })

  it('asks once when a child joins a year after claims were confirmed in it, and again for a second child', async () => {
    await dental('confirmed')
    const mei = (await addChild(db, { name: 'Mei', birthDate: '2026-07-04', claimedBy: person })).id
    const first = await dental('suggested')
    expect(await suggestion(first.id)).toMatchObject({ hold: 'who', ticked: false })
    await answer(first.id, 'self')
    await confirmClaim(db, first.id)
    const next = await dental('suggested')
    expect(await suggestion(next.id)).toMatchObject({ group: 'right', ticked: true })
    await addChild(db, { name: 'Ben', birthDate: '2026-11-30', claimedBy: person })
    expect(await suggestion(next.id)).toMatchObject({ hold: 'who', ticked: false })
    expect((await suggestion(next.id))?.answers.map(a => a.name)).toEqual([null, 'Mei', 'Ben'])
    expect(mei).toBeTruthy()
  })

  it('asks which child a nursery bill was for once when there are two, and then follows that answer', async () => {
    const mei = (await addChild(db, { name: 'Mei', birthDate: '2024-07-04', claimedBy: person })).id
    const nursery = (status: 'suggested' | 'confirmed') => dental(status, 2026, { code: 'CHILDCARE_NURSERY' })
    await nursery('confirmed')
    await addChild(db, { name: 'Ben', birthDate: '2025-11-30', claimedBy: person })
    const first = await nursery('suggested')
    expect(await suggestion(first.id)).toMatchObject({ hold: 'who', ticked: false })
    await answer(first.id, 'child', mei)
    await confirmClaim(db, first.id)
    const next = await nursery('suggested')
    expect(await suggestion(next.id)).toMatchObject({ group: 'right', hold: null, ticked: true })
    expect((await confirmMany(db, person, [next.id])).confirmed).toMatchObject([{ claimant: 'child', childId: mei }])
  })

  it('follows one answer after a divorce, though the issuer’s earlier bills were for the spouse', async () => {
    await marry(2026)
    const gym = (status: 'suggested' | 'confirmed', extra: Extra = {}) => dental(status, 2026, { code: 'LIFESTYLE_SPORTS', ...extra })
    await gym('confirmed', { claimant: 'spouse' })
    await gym('confirmed', { claimant: 'spouse' })
    await savePersonYear(db, person, 2026, { maritalStatus: 'divorced', facts })
    // A parent is still possible, so it is asked: once.
    const first = await gym('suggested')
    expect(await suggestion(first.id)).toMatchObject({ hold: 'who', ticked: false })
    await answer(first.id, 'self')
    await confirmClaim(db, first.id)
    const next = await gym('suggested')
    expect(await suggestion(next.id)).toMatchObject({ group: 'right', hold: null, ticked: true })
    // One press claims at once, so it stays away from an issuer whose bills were for two people.
    expect(await repeatHabits(db, person, 2026)).toEqual([])
  })

  it('offers a child from the year they were born, however late they are added', async () => {
    const early = await dental('suggested', 2026)
    await savePersonYear(db, person, 2027, { maritalStatus: 'single', facts })
    const late = await dental('suggested', 2027)
    await addChild(db, { name: 'Mei', birthDate: '2027-07-04', claimedBy: person })
    expect(await suggestion(early.id, 2026)).toMatchObject({ hold: null, answers: [] })
    expect((await view(2026)).claims.find(c => c.id === early.id)).toMatchObject({ claimant: 'self' })
    expect((await suggestion(late.id, 2027))?.answers.map(a => a.name)).toEqual([null, 'Mei'])
    // Added now, born earlier: in the household of every year since.
    await addChild(db, { name: 'Ben', birthDate: '2025-02-01', claimedBy: person })
    expect((await suggestion(early.id, 2026))?.answers.map(a => a.name)).toEqual([null, 'Ben'])
    expect((await suggestion(late.id, 2027))?.answers.map(a => a.name)).toEqual([null, 'Ben', 'Mei'])
  })

  it('stores no answer on a suggestion that had only one, so a suggestion made while single asks once married', async () => {
    const read = await dental('suggested')
    expect(await row(read.id)).toMatchObject({ claimant: null, answeredAmong: null })
    const ask: AskModel = async () => { throw new Error('not read') }
    const tools = chatTools({ db, vault, ask, personId: person, chatId: '11111111-1111-4111-8111-111111111111', today: '2026-12-25', files: new Map(), shown: new Set() })
    const told = await tools.suggest_claims.execute({ year: 2026, claims: [{ code: 'MEDICAL_DENTAL', amount: '80', label: 'Scaling' }] }, { toolCallId: 'call', messages: [], context: undefined })
    if ('problem' in told) throw new Error(told.problem)
    const chatted = told.suggested[0]!.claimId
    expect(await row(chatted)).toMatchObject({ claimant: null, answeredAmong: null })
    // Shown as “Me” while that is the only answer.
    expect((await view()).claims.filter(c => c.status === 'suggested').map(c => c.claimant)).toEqual(['self', 'self'])
    await marry(2026)
    for (const id of [read.id, chatted]) {
      expect(await suggestion(id)).toMatchObject({ hold: 'who', ticked: false })
      await expect(confirmClaim(db, id)).rejects.toMatchObject({ statusCode: 409 })
    }
  })

  it('asks again about an answer saved on a suggestion before someone else became possible', async () => {
    const own = await dental('suggested')
    await answer(own.id, 'self')
    expect(await row(own.id)).toMatchObject({ claimant: 'self', answeredAmong: ['self'] })
    await marry(2026)
    expect(await suggestion(own.id)).toMatchObject({ hold: 'who', ticked: false })
    expect((await confirmMany(db, person, [own.id])).left).toEqual([expect.objectContaining({ reason: 'who' })])
    await answer(own.id, 'self')
    expect(await suggestion(own.id)).toMatchObject({ hold: null })
    const pressed = await confirmMany(db, person, [own.id])
    expect(pressed.confirmed).toEqual([expect.objectContaining({ claimant: 'self', was: { claimant: 'self', childId: null, answeredAmong: ['self', 'spouse'] } })])
    expect(await undoConfirmed(db, person, pressed.confirmed)).toEqual({ undone: [own.id], changed: [] })
    expect(await row(own.id)).toMatchObject({ status: 'suggested', claimant: 'self', answeredAmong: ['self', 'spouse'] })
  })

  describe('repeat bills', () => {
    const waiting = (year: number) => receipt(year)
    const offer = async (year = 2026) => repeatOffer(await listDocuments(db, vault, { personId: person, year }), await repeatHabits(db, person, year))

    it('are not claimed in one press for “Me” once the year has a spouse, until one is answered', async () => {
      await dental('confirmed')
      const bill = await waiting(2026)
      expect((await offer())?.documentIds).toEqual([bill])
      await marry(2026)
      expect(await repeatHabits(db, person, 2026)).toEqual([{ issuer: 'klinik gigi contoh', code: 'MEDICAL_DENTAL', name: expect.any(String), claimant: null, childId: null }])
      expect(await offer()).toBeNull()
      await expect(claimRepeats(db, { personId: person, year: 2026, issuer: 'klinik gigi contoh', documentIds: [bill] })).rejects.toMatchObject({ statusCode: 409 })
      // Claimed by hand, with the question answered.
      await addClaim(db, { personId: person, year: 2026, code: 'MEDICAL_DENTAL', amountSen: RM(80), claimant: 'self', status: 'confirmed', documentIds: [bill] })
      const more = await waiting(2026)
      expect((await offer())?.documentIds).toEqual([more])
      expect((await offer())?.habit).toMatchObject({ claimant: 'self' })
    })

    it('do not carry last year’s “Me” into the first married year, or into a year with a first child', async () => {
      await dental('confirmed')
      await marry(2027)
      await waiting(2027)
      expect(await offer(2027)).toBeNull()
      expect(await repeatHabits(db, person, 2027)).toMatchObject([{ code: 'MEDICAL_DENTAL', claimant: null }])

      await savePersonYear(db, person, 2027, { maritalStatus: 'single', facts })
      expect(await offer(2027)).not.toBeNull()
      await addChild(db, { name: 'Mei', birthDate: '2027-07-04', claimedBy: person })
      expect(await offer(2027)).toBeNull()
    })
  })

  describe('claims already confirmed', () => {
    it('are left as they are, and said once on Year when a spouse or a first child becomes possible', async () => {
      const a = await dental('confirmed')
      const b = await addClaim(db, { personId: person, year: 2026, code: 'LIFESTYLE', amountSen: RM(40), claimant: null, status: 'confirmed' })
      // For nobody but the taxpayer, so it is not about them.
      await addClaim(db, { personId: person, year: 2026, code: 'EDUCATION_SELF', amountSen: RM(900), claimant: null, status: 'confirmed' })
      expect((await view()).couldBeFor).toBeNull()
      await marry(2026)
      const seen = await view()
      expect(seen.couldBeFor).toEqual({ who: ['spouse'], claimIds: [a.id, b.id] })
      expect(seen.claims.filter(c => c.status === 'confirmed').map(c => c.claimant)).toEqual(['self', 'self', 'self'])
      expect(seen.next.kind).not.toBe('couldBeFor')

      // Opening one and saving it settles that one.
      await answer(a.id, 'spouse')
      expect((await view()).couldBeFor).toEqual({ who: ['spouse'], claimIds: [b.id] })
      // Dismissed for good, and it is no answer: the next bill from the issuer is still asked about.
      await keepWho(db, person, 2026)
      expect((await view()).couldBeFor).toBeNull()
      expect(await row(b.id)).toMatchObject({ claimant: 'self', answeredAmong: ['self'], whoKept: ['spouse'] })
      await keepWho(db, person, 2026)
      expect((await view()).couldBeFor).toBeNull()

      // A claim made since was asked about the spouse, and a first child is another change.
      const c = await dental('confirmed', 2026, { claimant: 'self' })
      expect((await view()).couldBeFor).toBeNull()
      await addChild(db, { name: 'Mei', birthDate: '2026-07-04', claimedBy: person })
      expect((await view()).couldBeFor).toEqual({ who: ['child'], claimIds: [b.id, c.id] })
      await keepWho(db, person, 2026)
      await addChild(db, { name: 'Ben', birthDate: '2026-11-30', claimedBy: person })
      expect((await view()).couldBeFor).toBeNull()
    })

    it('puts the line back when Dismiss is undone, and leaves an earlier Dismiss alone', async () => {
      const a = await dental('confirmed')
      await marry(2026)
      const line = (await view()).couldBeFor
      const kept = await keepWho(db, person, 2026)
      expect(kept).toEqual([{ id: a.id, who: ['spouse'] }])
      expect((await view()).couldBeFor).toBeNull()
      await undoKeptWho(db, person, kept)
      expect((await view()).couldBeFor).toEqual(line)
      expect(await row(a.id)).toMatchObject({ claimant: 'self', answeredAmong: ['self'], whoKept: [] })

      await keepWho(db, person, 2026)
      await addChild(db, { name: 'Mei', birthDate: '2026-07-04', claimedBy: person })
      const again = await keepWho(db, person, 2026)
      expect(again).toEqual([{ id: a.id, who: ['child'] }])
      await undoKeptWho(db, person, again)
      expect(await row(a.id)).toMatchObject({ whoKept: ['spouse'] })
      expect((await view()).couldBeFor).toEqual({ who: ['child'], claimIds: [a.id] })
      // Another person's claim is not touched.
      const other = (await addTaxpayer(db, { name: 'Badrul', birthDate: '1990-05-01', gender: 'male' })).id
      await undoKeptWho(db, other, [{ id: a.id, who: ['spouse'] }])
      expect(await row(a.id)).toMatchObject({ whoKept: ['spouse'] })
    })

    it('says nothing in a year that was married all along, or of another person’s claims', async () => {
      await marry(2026)
      await dental('confirmed', 2026, { claimant: 'self' })
      expect((await view()).couldBeFor).toBeNull()
      const other = (await addTaxpayer(db, { name: 'Badrul', birthDate: '1990-05-01', gender: 'male' })).id
      await savePersonYear(db, other, 2026, { maritalStatus: 'single', facts })
      const theirs = await addClaim(db, { personId: other, year: 2026, code: 'LIFESTYLE', amountSen: RM(40), claimant: null, status: 'confirmed' })
      await savePersonYear(db, other, 2026, { maritalStatus: 'married', facts })
      await keepWho(db, person, 2026)
      expect(await row(theirs.id)).toMatchObject({ whoKept: [] })
    })

    it('keeps a claim for a spouse after a divorce, not counted, with the reason', async () => {
      await marry(2026)
      const theirs = await dental('confirmed', 2026, { claimant: 'spouse' })
      await savePersonYear(db, person, 2026, { maritalStatus: 'divorced', facts })
      const seen = await view()
      expect(seen.claims.find(c => c.id === theirs.id)).toMatchObject({ claimant: 'spouse', claimantProblem: 'You were not married that year.' })
      expect(seen.confirmed.claims.find(c => c.id === theirs.id)?.status).toBe('ineligible')
      expect(seen.couldBeFor).toBeNull()
      // A bill from that issuer is “Me” again without a question: nobody else is possible.
      const next = await dental('suggested')
      expect(await suggestion(next.id)).toMatchObject({ group: 'right', hold: null })
      expect((await view()).claims.find(c => c.id === next.id)).toMatchObject({ claimant: 'self' })
    })
  })

  it('records, for answers saved before it kept a record, the choices of their year as it stands', async () => {
    const old = await dental('confirmed')
    const waitingOne = await dental('suggested')
    await db.update(claims).set({ answeredAmong: null })
    await db.update(claims).set({ claimant: 'self' }).where(eq(claims.id, waitingOne.id))
    expect(await stampKnownAnswers(db)).toBe(2)
    expect(await row(old.id)).toMatchObject({ answeredAmong: ['self'] })
    expect(await row(waitingOne.id)).toMatchObject({ answeredAmong: ['self'] })
    expect(await stampKnownAnswers(db)).toBe(0)
    await marry(2026)
    expect(await suggestion(waitingOne.id)).toMatchObject({ hold: 'who' })
  })
})
