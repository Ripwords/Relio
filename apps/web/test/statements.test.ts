import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PDFDocument } from '@napi-rs/canvas'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '../db/client'
import { claims, documentPremiums, policyAnswers } from '../db/schema'
import type { AskModel } from '../server/lib/ask-model'
import { addClaim, confirmMany, removeClaim } from '../server/services/claims'
import { saveDocument, type Vault } from '../server/services/documents'
import { addSource } from '../server/services/income'
import { addChild, addTaxpayer, removePerson, savePersonYear } from '../server/services/people'
import { readWithProvider } from '../server/services/reading'
import { answerPays, removeLineClaim, restoreLineClaim, sayLine, settleEveryone, statementsOf } from '../server/services/statements'
import { yearView } from '../server/services/year'
import { checkYear } from '../server/services/year-checks'
import { issuedToSomeoneElse, policyKey, saysSomething, PAID_BY_OTHER } from '../shared/statements'
import { emptyTables, RM, testDb } from './db'

const TODAY = '2026-12-25'
const L = 'LIFE_INSURANCE'
const M = 'INSURANCE_EDU_MEDICAL'

describe('who a statement is issued to', () => {
  const other = (addressee: string | null, person = 'Nur Aina binti Rahman'): boolean => issuedToSomeoneElse(addressee, person)

  it.each([
    'NUR AINA BINTI RAHMAN', 'nur aina bt rahman', 'Nur Aina Rahman', 'RAHMAN NUR AINA', 'Puan Nur Aina Binti Rahman', 'NURAINA BINTI RAHMAN', 'NUR AINA', 'Nur Ainaa binti Rahman',
  ])('takes %s for the same person', (addressee) => {
    expect(other(addressee)).toBe(false)
  })
  it('tolerates a/l and order in other naming forms', () => {
    expect(issuedToSomeoneElse('KUMAR A/L RAJAN', 'Kumar Rajan')).toBe(false)
    expect(issuedToSomeoneElse('LIM, WEI JIE', 'Lim Wei Jie')).toBe(false)
    expect(issuedToSomeoneElse('WEI JIE LIM', 'Lim Wei Jie')).toBe(false)
  })
  it.each(['SITI HAJAR BINTI RAHMAN', 'AHMAD FAUZI BIN RAHMAN', 'NUR ALIA BINTI RAHMAN ISMAIL'])('flags %s as someone else', (addressee) => {
    expect(other(addressee)).toBe(true)
  })
  it('flags a relative with the same family name', () => {
    expect(issuedToSomeoneElse('LIM MEI LING', 'Lim Wei Jie')).toBe(true)
  })
  it.each([null, '', 'AINA', 'Contoh Maju Sdn Bhd', 'A. R.'])('does not flag %j, which says too little', (addressee) => {
    expect(other(addressee)).toBe(false)
  })
  it('does not flag when the person is recorded by a short name', () => {
    expect(issuedToSomeoneElse('SITI HAJAR BINTI RAHMAN', 'Aina')).toBe(false)
  })
  it('knows a policy by its number however it is printed, and by its document when none is printed', () => {
    expect(policyKey('pl-0042 118', 'd')).toBe(policyKey('PL0042118', 'x'))
    expect(policyKey(null, 'd')).toBe('document:d')
    expect(policyKey('-', 'd')).toBe('document:d')
  })
})

describe('an insurer’s premium statement', () => {
  let db: Db
  let vault: Vault
  let person: string
  let root: string
  let files = 0
  beforeAll(async () => {
    db = await testDb()
    root = await mkdtemp(join(tmpdir(), 'relio-statements-'))
    vault = { dir: join(root, 'documents'), key: 'k'.repeat(32), backupRunningFile: join(root, 'running') }
  })
  beforeEach(async () => {
    await emptyTables(db)
    person = (await addTaxpayer(db, { name: 'Nur Aina binti Rahman', birthDate: '1990-05-01', gender: 'female' })).id
    await savePersonYear(db, person, 2025, { maritalStatus: 'single' })
  })
  afterAll(() => rm(root, { recursive: true, force: true }))

  type Premium = Awaited<ReturnType<AskModel>>['premiums'][number]
  const line = (label: string, coverageType: string | null, amount: string, policyNo: string | null = 'PL-0042118'): Premium =>
    ({ label, kind: 'other', insured: null, amount, policyNo, coverageType })
  const EDUCATION = line('Bright Start Plan', 'EDUCATION', '2,400.00')
  const MEDICAL = line('Care Shield Rider', 'MEDICAL', '1,800.00')
  const statementOf = (premiums: Premium[], over: Partial<Awaited<ReturnType<AskModel>>> = {}): AskModel => async () =>
    ({ kind: 'receipt', vendor: 'Contoh Life Assurance', date: '2025-12-31', total: null, currency: 'MYR', reliefCode: null, premiums, pay: null, credit: null, addressee: 'NUR AINA BINTI RAHMAN', ...over })
  async function add(year = 2025): Promise<string> {
    const doc = new PDFDocument()
    doc.beginPage(595, 842).fillText(`Premium statement ${++files}`, 40, 60)
    doc.endPage()
    return (await saveDocument(db, vault, { personId: person, year, fileName: `statement-${files}.pdf`, bytes: doc.close() })).id
  }
  const read = async (reply: AskModel, id?: string) => readWithProvider(db, vault, id ?? await add(), reply, TODAY)
  const filed = async () => (await db.select().from(claims)).map(c => [c.code, c.amountSen, c.note, c.status]).sort()
  const shown = async (year = 2025) => (await statementsOf(db, person, { year })).map(s => ({ pays: s.pays, lines: s.lines.map(l => [l.label, l.state, l.reason, l.action]) }))
  const lineId = async (label: string) => (await db.select().from(documentPremiums)).find(l => l.label === label)!.id

  describe('the case it was built for: education and medical, no children', () => {
    it('suggests the medical line and shows the education line as not counting, with the way out', async () => {
      const result = await read(statementOf([EDUCATION, MEDICAL]))
      expect(await filed()).toEqual([[M, 1800_00, 'Care Shield Rider', 'suggested']])
      expect(result).toMatchObject({ code: M, unfiled: [{ label: 'Bright Start Plan', amountSen: 2400_00, reason: 'Needs your child as the beneficiary.' }] })
      expect(await shown()).toEqual([{ pays: null, lines: [
        ['Bright Start Plan', 'notCounted', 'Needs your child as the beneficiary.', 'addChild'],
        ['Care Shield Rider', 'suggested', null, null],
      ] }])
    })

    it('turns the education line into a suggestion once a child is added, and back when the child is removed', async () => {
      await read(statementOf([EDUCATION, MEDICAL]))
      const child = await addChild(db, { name: 'Adam', birthDate: '2018-03-01', claimedBy: person })
      await settleEveryone(db)
      expect(await filed()).toEqual([[M, 1800_00, 'Care Shield Rider', 'suggested'], [M, 2400_00, 'Bright Start Plan', 'suggested']])
      await removePerson(db, child.id)
      await settleEveryone(db)
      expect(await filed()).toEqual([[M, 1800_00, 'Care Shield Rider', 'suggested']])
      expect((await shown())[0]?.lines[0]).toEqual(['Bright Start Plan', 'notCounted', 'Needs your child as the beneficiary.', 'addChild'])
    })

    it('does not count a child born after the year of the statement', async () => {
      await read(statementOf([EDUCATION]))
      await addChild(db, { name: 'Adam', birthDate: '2026-03-01', claimedBy: person })
      await settleEveryone(db)
      expect(await filed()).toEqual([])
    })

    it('counts nothing for the education line in the year’s tax, at either end of the estimate', async () => {
      await addSource(db, { personId: person, kind: 'job', name: 'Contoh Works', startDate: '2025-01-01', monthlySen: RM(9000) })
      const before = await yearView(db, person, 2025, TODAY)
      await read(statementOf([EDUCATION, MEDICAL]))
      const waiting = await yearView(db, person, 2025, TODAY)
      expect(waiting.confirmed.taxSen).toBe(before.confirmed.taxSen)
      expect(waiting.possible.reliefSen - before.possible.reliefSen).toBe(1800_00)
      const [suggested] = await db.select().from(claims)
      await confirmMany(db, person, [suggested!.id])
      const after = await yearView(db, person, 2025, TODAY)
      expect(after.confirmed.reliefSen - before.confirmed.reliefSen).toBe(1800_00)
      expect(after.confirmed.taxSen).toBeLessThan(before.confirmed.taxSen)
      // Nothing of the statement is left waiting: the education line adds nothing to what could still count.
      expect(after.possible.reliefSen - after.confirmed.reliefSen).toBe(before.possible.reliefSen - before.confirmed.reliefSen)
      expect(after.statements[0]?.lines.map(l => l.state)).toEqual(['notCounted', 'confirmed'])
    })
  })

  describe('every coverage type', () => {
    it('files each line by the table', async () => {
      await read(statementOf([
        line('Term Life', 'LIFE', '1000'), line('TPD Rider', 'Disability', '200'), line('Scholar Plan', 'LIFE / EDUCATION', '300'),
        line('Medical Card', 'Medical', '400'), line('CI Rider', 'CRITICAL ILLNESS', '500'), line('CI Plus', 'Critical Illness Type 2', '600'),
        line('Savings Booster', 'SAVINGS', '700'), line('Mystery', '???', '800'),
      ]))
      expect(await filed()).toEqual([
        [M, 400_00, 'Medical Card', 'suggested'], [M, 600_00, 'CI Plus', 'suggested'],
        [L, 1000_00, 'Term Life', 'suggested'], [L, 200_00, 'TPD Rider', 'suggested'], [L, 300_00, 'Scholar Plan', 'suggested'], [L, 500_00, 'CI Rider', 'suggested'],
      ].sort())
      const [statement] = await statementsOf(db, person, { year: 2025 })
      expect(statement?.lines.filter(l => l.state === 'notCounted').map(l => [l.label, l.reason, l.action])).toEqual([
        ['Savings Booster', 'Say what this covers.', 'sayCovers'], ['Mystery', 'Say what this covers.', 'sayCovers'],
      ])
    })

    it('offers the choice for critical illness at the line, says which was taken and why, and follows the person', async () => {
      await read(statementOf([line('CI Rider', 'CRITICAL ILLNESS', '500')]))
      const ci = async () => (await statementsOf(db, person, { year: 2025 }))[0]?.lines[0]
      expect(await ci()).toMatchObject({
        state: 'suggested', reason: expect.stringMatching(/life insurance.*more of it counts/),
        choices: [{ code: M, amountSen: 300_00, picked: false }, { code: L, amountSen: 500_00, picked: true }],
      })
      await sayLine(db, await lineId('CI Rider'), { chosen: M })
      expect(await filed()).toEqual([[M, 300_00, 'CI Rider', 'suggested']])
      expect(await ci()).toMatchObject({ reason: expect.stringMatching(/60%/), countsSen: 300_00, choices: [{ picked: true }, { picked: false }] })
      await sayLine(db, await lineId('CI Rider'), { chosen: null })
      expect(await filed()).toEqual([[L, 500_00, 'CI Rider', 'suggested']])
    })

    it('takes 60% under medical by itself when life insurance is at its limit', async () => {
      await addSource(db, { personId: person, kind: 'job', name: 'Contoh Works', startDate: '2025-01-01', monthlySen: RM(9000) })
      await addClaim(db, { personId: person, year: 2025, code: L, amountSen: 3000_00, claimant: 'self', status: 'confirmed' })
      await read(statementOf([line('CI Rider', 'CRITICAL ILLNESS', '500')]))
      expect(await filed()).toContainEqual([M, 300_00, 'CI Rider', 'suggested'])
    })

    it('lets the person say what an unknown type covers, and take it back', async () => {
      await read(statementOf([line('Savings Booster', 'SAVINGS', '700')]))
      expect(await filed()).toEqual([])
      await sayLine(db, await lineId('Savings Booster'), { said: 'medical' })
      expect(await filed()).toEqual([[M, 700_00, 'Savings Booster', 'suggested']])
      await sayLine(db, await lineId('Savings Booster'), { said: 'none' })
      expect(await filed()).toEqual([])
      expect((await shown())[0]?.lines[0]).toEqual(['Savings Booster', 'notCounted', 'You said this is not cover that counts.', 'sayCovers'])
      await sayLine(db, await lineId('Savings Booster'), { said: null })
      expect((await shown())[0]?.lines[0]).toEqual(['Savings Booster', 'notCounted', 'Say what this covers.', 'sayCovers'])
    })

    it('files life with education under education only when the person says their child is the nominee', async () => {
      await addChild(db, { name: 'Adam', birthDate: '2018-03-01', claimedBy: person })
      await read(statementOf([line('Scholar Plan', 'LIFE / EDUCATION', '300')]))
      expect(await filed()).toEqual([[L, 300_00, 'Scholar Plan', 'suggested']])
      await sayLine(db, await lineId('Scholar Plan'), { chosen: M })
      expect(await filed()).toEqual([[M, 300_00, 'Scholar Plan', 'suggested']])
    })

    it('keeps today’s behaviour for a statement that prints no coverage type', async () => {
      await read(statementOf([{ label: 'Life cover', kind: 'life', insured: 'self', amount: '1800' }, { label: 'Waiver', kind: 'waiver', insured: 'self', amount: '120' }]))
      expect(await filed()).toEqual([[L, 1800_00, 'Life cover', 'suggested']])
      expect((await shown())[0]?.lines[1]).toEqual(['Waiver', 'notCounted', 'LHDN does not allow waiver riders.', null])
    })
  })

  describe('a statement issued to someone else', () => {
    const toOther = { addressee: 'SITI HAJAR BINTI RAHMAN' }

    it('asks once at the document, and suggests nothing until it is answered', async () => {
      const id = await add()
      const result = await read(statementOf([EDUCATION, MEDICAL], toOther), id)
      expect(result.claimIds).toEqual([])
      expect(await filed()).toEqual([])
      const [statement] = await statementsOf(db, person, { documentIds: [id] })
      expect(statement).toMatchObject({ pays: 'ask' })
      expect(saysSomething(statement!)).toBe(true)
      // Only that it is someone else is kept, never who.
      expect(JSON.stringify([await db.select().from(documentPremiums), await db.select().from(policyAnswers), statement])).not.toMatch(/HAJAR/i)
    })

    it('suggests as usual when the person pays, and shows everything as not counting when they do not', async () => {
      const id = await add()
      await read(statementOf([EDUCATION, MEDICAL], toOther), id)
      await answerPays(db, id, true)
      expect(await filed()).toEqual([[M, 1800_00, 'Care Shield Rider', 'suggested']])
      expect(await shown()).toMatchObject([{ pays: 'yes', lines: [['Bright Start Plan', 'notCounted', 'Needs your child as the beneficiary.', 'addChild'], ['Care Shield Rider', 'suggested', null, null]] }])
      await answerPays(db, id, false)
      expect(await filed()).toEqual([])
      expect(await shown()).toEqual([{ pays: 'no', lines: [['Bright Start Plan', 'notCounted', PAID_BY_OTHER, null], ['Care Shield Rider', 'notCounted', PAID_BY_OTHER, null]] }])
      await answerPays(db, id, true)
      expect(await filed()).toEqual([[M, 1800_00, 'Care Shield Rider', 'suggested']])
      await answerPays(db, id, null)
      expect(await shown()).toMatchObject([{ pays: 'ask' }])
      expect(await filed()).toEqual([])
    })

    it('remembers the answer by policy number, so next year’s statement of the same policy does not ask', async () => {
      const first = await add()
      await read(statementOf([MEDICAL], toOther), first)
      await answerPays(db, first, true)
      const next = await add(2026)
      const result = await read(statementOf([line('Care Shield Rider', 'MEDICAL', '1,950.00', 'PL 0042118')], { ...toOther, date: '2026-12-20' }), next)
      expect(result.claimIds).toHaveLength(1)
      expect(await statementsOf(db, person, { documentIds: [next] })).toMatchObject([{ pays: 'yes' }])
      // Another policy on a later statement is asked about, and the one answered is still not.
      const mixed = await add(2026)
      await read(statementOf([line('Care Shield Rider', 'MEDICAL', '10.00', 'PL-0042118'), line('Other Plan', 'LIFE', '20.00', 'ZX-99001')], { ...toOther, date: '2026-12-21' }), mixed)
      expect(await statementsOf(db, person, { documentIds: [mixed] })).toMatchObject([{ pays: 'ask', lines: [{ state: 'suggested' }, { state: 'notCounted' }] }])
    })

    it('does not ask about a statement issued to the person, however the name is printed', async () => {
      await read(statementOf([MEDICAL], { addressee: 'PUAN NUR AINA BT RAHMAN' }))
      expect(await shown()).toMatchObject([{ pays: null }])
      expect(await filed()).toHaveLength(1)
    })
  })

  describe('what the person already decided', () => {
    it('does not suggest again what the person removed, until they ask', async () => {
      const id = await add()
      await read(statementOf([MEDICAL]), id)
      const [claim] = await db.select().from(claims)
      await removeClaim(db, claim!.id)
      await read(statementOf([MEDICAL]), id)
      await settleEveryone(db)
      expect(await filed()).toEqual([])
      expect((await shown())[0]?.lines[0]).toEqual(['Care Shield Rider', 'notCounted', 'You removed this suggestion.', 'suggestAgain'])
      await sayLine(db, await lineId('Care Shield Rider'), { again: true })
      expect(await filed()).toEqual([[M, 1800_00, 'Care Shield Rider', 'suggested']])
    })

    /** Two statements read before lines were kept: their claims were confirmed as the reading then suggested them. */
    async function legacy(): Promise<string[]> {
      const ids = [await add(), await add()]
      for (const id of ids) {
        await addClaim(db, { personId: person, year: 2025, code: M, amountSen: 2400_00, claimant: 'self', note: 'Bright Start Plan', status: 'confirmed', documentIds: [id] })
        await addClaim(db, { personId: person, year: 2025, code: M, amountSen: 1800_00, claimant: 'self', note: 'Care Shield Rider', status: 'confirmed', documentIds: [id] })
      }
      return ids
    }
    const check = async () => checkYear(db, person, 2025, { today: TODAY, only: ['premiumsNotCounted', 'statementsNotChecked'] })

    it('says a statement read before this needs reading again, and changes nothing', async () => {
      const ids = await legacy()
      const before = await filed()
      expect((await yearView(db, person, 2025, TODAY)).uncheckedStatements.sort()).toEqual([...ids].sort())
      expect(await check()).toMatchObject([{ kind: 'statementsNotChecked', severity: 'look', detail: expect.stringContaining('2 insurance statements were read before'), action: { to: expect.stringContaining('/records?document=') } }])
      await settleEveryone(db)
      expect(await filed()).toEqual(before)
    })

    it('leaves confirmed claims exactly as they are when read again, and says which cannot count and why', async () => {
      const ids = await legacy()
      const before = await db.select().from(claims).orderBy(claims.id)
      for (const id of ids) expect((await read(statementOf([EDUCATION, MEDICAL]), id)).claimIds).toEqual([])
      expect(await db.select().from(claims).orderBy(claims.id)).toEqual(before)
      expect(await shown()).toEqual([1, 2].map(() => ({ pays: null, lines: [
        ['Bright Start Plan', 'wrong', 'Needs your child as the beneficiary.', 'removeClaim'],
        ['Care Shield Rider', 'confirmed', null, null],
      ] })))
      const findings = await check()
      expect(findings).toHaveLength(2)
      expect(findings[0]).toMatchObject({
        kind: 'premiumsNotCounted', severity: 'fix', detail: expect.stringMatching(/1 confirmed claim, RM\s2,400, cannot count as it stands\. Bright Start Plan: Needs your child as the beneficiary\./),
        items: [{ type: 'claim' }], action: { label: 'Remove this claim', to: `/records?document=${ids[0]}` },
      })
    })

    it('removes such a claim only when the person says so, and puts it back exactly', async () => {
      const [id] = await legacy()
      await read(statementOf([EDUCATION, MEDICAL]), id)
      const before = await db.select().from(claims).orderBy(claims.id)
      const taken = await removeLineClaim(db, await lineId('Bright Start Plan'))
      expect(taken).toMatchObject({ code: M, amountSen: 2400_00, status: 'confirmed' })
      expect(await db.select().from(claims)).toHaveLength(3)
      expect((await statementsOf(db, person, { documentIds: [id!] }))[0]?.lines[0]).toMatchObject({ state: 'notCounted', reason: 'Needs your child as the beneficiary.', action: 'addChild' })
      await restoreLineClaim(db, await lineId('Bright Start Plan'), JSON.parse(JSON.stringify(taken)))
      await restoreLineClaim(db, await lineId('Bright Start Plan'), JSON.parse(JSON.stringify(taken)))
      expect(await db.select().from(claims).orderBy(claims.id)).toEqual(before)
      expect((await statementsOf(db, person, { documentIds: [id!] }))[0]?.lines[0]).toMatchObject({ state: 'wrong', claimId: taken!.id })
    })

    it('never changes a confirmed claim when the household or an answer changes', async () => {
      const [id] = await legacy()
      await read(statementOf([EDUCATION, MEDICAL], { addressee: 'SITI HAJAR BINTI RAHMAN' }), id)
      const before = await db.select().from(claims).orderBy(claims.id)
      // Unanswered, what is confirmed stands and only the education line is questioned.
      expect((await shown())[0]).toMatchObject({ pays: 'ask', lines: [['Bright Start Plan', 'wrong', 'Needs your child as the beneficiary.', 'removeClaim'], ['Care Shield Rider', 'confirmed', null, null]] })
      await answerPays(db, id!, false)
      expect((await shown())[0]?.lines.map(l => [l[1], l[2]])).toEqual([['wrong', PAID_BY_OTHER], ['wrong', PAID_BY_OTHER]])
      await answerPays(db, id!, true)
      await addChild(db, { name: 'Adam', birthDate: '2018-03-01', claimedBy: person })
      await settleEveryone(db)
      expect((await shown())[0]?.lines.map(l => l[1])).toEqual(['confirmed', 'confirmed'])
      expect(await db.select().from(claims).orderBy(claims.id)).toEqual(before)
    })

    it('says when a confirmed claim counts more than the rules give', async () => {
      const id = await add()
      await addClaim(db, { personId: person, year: 2025, code: M, amountSen: 500_00, claimant: 'self', note: 'CI Rider', status: 'confirmed', documentIds: [id] })
      await read(statementOf([line('CI Rider', 'CRITICAL ILLNESS', '500')]), id)
      expect((await shown())[0]?.lines[0]).toEqual(['CI Rider', 'wrong', expect.stringMatching(/Only RM\s300 of this counts/), 'removeClaim'])
    })
  })
})
