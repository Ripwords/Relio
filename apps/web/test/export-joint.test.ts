import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { unzipSync } from 'fflate'
import { afterEach, beforeAll, beforeEach, expect, it } from 'vitest'
import { DONATION_APPROVED } from '@relio/tax-rules'
import type { Db } from '../db/client'
import { pdfText } from '../server/lib/pdf-text'
import { addClaim } from '../server/services/claims'
import type { Vault } from '../server/services/documents'
import { exportYear } from '../server/services/export'
import { fileYear } from '../server/services/filing'
import { addSource } from '../server/services/income'
import { addTaxpayer, savePersonYear } from '../server/services/people'
import { ruleDetail, saveChange } from '../server/services/rule-edits'
import { yearView } from '../server/services/year'
import { RM, emptyTables, testDb } from './db'

let db: Db
let root: string
let vault: Vault
beforeAll(async () => { db = await testDb() })
beforeEach(async () => {
  await emptyTables(db)
  root = await mkdtemp(join(tmpdir(), 'relio-test-'))
  vault = { dir: join(root, 'documents'), key: 'k'.repeat(32), backupRunningFile: join(root, 'running') }
})
afterEach(() => rm(root, { recursive: true, force: true }))

async function summaryOf(personId: string): Promise<string> {
  const chunks: Uint8Array[] = []
  for await (const chunk of exportYear(db, vault, personId, 2026, '2027-03-02')) chunks.push(chunk)
  const pdf = unzipSync(Buffer.concat(chunks))['summary.pdf']
  if (!pdf) throw new Error('no summary')
  return (await pdfText(pdf) ?? '').replace(/\s+/g, ' ')
}

it('prints the filed joint return for both spouses, with incomes that add up', async () => {
  const a = await addTaxpayer(db, { name: 'Adam', birthDate: '1988-01-01', gender: 'male' })
  const b = await addTaxpayer(db, { name: 'Bella', birthDate: '1989-01-01', gender: 'female', spouseOf: a.id })
  for (const { id } of [a, b]) {
    await savePersonYear(db, id, 2026, { maritalStatus: 'married', facts: { selfIsDisabled: false, livedWithSpouseAllYear: true, isCitizen: true } })
  }
  const job = (personId: string, name: string, monthly: number) =>
    addSource(db, { personId, kind: 'job', name, startDate: '2026-01-01', monthlySen: RM(monthly) })
  await job(a.id, 'Bakery', 8000)
  await job(b.id, 'School', 3000)
  await fileYear(db, { personId: a.id, year: 2026, filedOn: '2027-02-01', type: 'joint' }, '2027-03-02')
  const before = await summaryOf(a.id)
  // Recorded after filing, so it is not on the return.
  await addClaim(db, { personId: b.id, year: 2026, code: 'LIFESTYLE', amountSen: RM(2000), claimant: 'self', status: 'confirmed' })

  for (const id of [a.id, b.id]) {
    const text = await summaryOf(id)
    expect(text).toContain('Figures as filed on 2027-02-01')
    expect(text).toContain('Adam’s return')
    expect(text).toContain('Bakery (Adam) 96,000.00')
    expect(text).toContain('School (Bella) 36,000.00')
    expect(text).toContain('Total income 132,000.00')
    expect(text).toContain('Spouse 4,000.00')
    expect(text).not.toContain('without income')
    expect(text.slice(text.indexOf('Income'))).toBe(before.slice(before.indexOf('Income')))
  }
})

it('can be filed on the other spouse’s return, from either side', async () => {
  const a = await addTaxpayer(db, { name: 'Adam', birthDate: '1988-01-01', gender: 'male' })
  const b = await addTaxpayer(db, { name: 'Bella', birthDate: '1989-01-01', gender: 'female', spouseOf: a.id })
  for (const [{ id }, selfIsDisabled] of [[a, false], [b, true]] as const) {
    await savePersonYear(db, id, 2026, { maritalStatus: 'married', facts: { selfIsDisabled, livedWithSpouseAllYear: true, isCitizen: true } })
  }
  await addSource(db, { personId: a.id, kind: 'job', name: 'Bakery', startDate: '2026-01-01', monthlySen: RM(9000) })
  await addSource(db, { personId: b.id, kind: 'job', name: 'School', startDate: '2026-01-01', monthlySen: RM(600) })
  expect((await yearView(db, a.id, 2026, '2027-03-02')).household?.best).toMatchObject({ kind: 'joint', under: b.id })
  await fileYear(db, { personId: a.id, year: 2026, filedOn: '2027-02-01', type: 'jointWithSpouse' }, '2027-03-02')
  for (const id of [a.id, b.id]) {
    const text = await summaryOf(id)
    expect(text).toContain('Bella’s return')
    expect(text).toContain('You are registered as disabled')
  }
})

it('names the rules the person changed, as they were when the year was filed', async () => {
  const { id } = await addTaxpayer(db, { name: 'Adam', birthDate: '1988-01-01', gender: 'male' })
  await addSource(db, { personId: id, kind: 'job', name: 'Bakery', startDate: '2026-01-01', monthlySen: RM(8000) })
  expect(await summaryOf(id)).not.toContain('rules you changed')
  const { name } = await ruleDetail(db, 2026, 'LIFESTYLE')
  await saveChange(db, 2026, { action: 'off', target: 'LIFESTYLE' })
  const line = `Worked out with rules you changed: ${name}.`
  expect(await summaryOf(id)).toContain(line)
  await fileYear(db, { personId: id, year: 2026, filedOn: '2027-02-01', type: 'separate' }, '2027-03-02')
  await saveChange(db, 2026, { action: 'on', target: 'LIFESTYLE' })
  expect(await summaryOf(id)).toContain(line)
})

it('takes a business loss and donations off before the total income', async () => {
  const { id } = await addTaxpayer(db, { name: 'Chan', birthDate: '1988-01-01', gender: 'male' })
  await savePersonYear(db, id, 2026, { maritalStatus: 'single', facts: { selfIsDisabled: false, isCitizen: true } })
  await addSource(db, { personId: id, kind: 'job', name: 'Bakery', startDate: '2026-01-01', monthlySen: RM(5000) })
  await addSource(db, { personId: id, kind: 'side', name: 'Shop', startDate: '2026-01-01', isRegular: true, entries: [{ kind: 'cost', date: '2026-03-01', amountSen: RM(4000), label: null }] })
  await addClaim(db, { personId: id, year: 2026, code: DONATION_APPROVED, amountSen: RM(500), claimant: 'self', status: 'confirmed' })
  const text = await summaryOf(id)
  expect(text).toMatch(/Income before losses 60,000\.00 Business loss this year \D?4,000\.00 Approved donations \D?500\.00 Total income 55,500\.00/)
})
