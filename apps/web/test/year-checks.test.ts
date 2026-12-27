import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '../db/client'
import { documentLinks, documentPay, documents, mailboxes } from '../db/schema'
import { addClaim } from '../server/services/claims'
import { fileYear } from '../server/services/filing'
import { addSource, setSourceYear } from '../server/services/income'
import { addTaxpayer, savePersonYear } from '../server/services/people'
import { checkYear, type CheckWith } from '../server/services/year-checks'
import { CHECK_KINDS, checkGroups, checksSummary, type CheckKind, type Finding } from '../shared/checks'
import { RM, emptyTables, testDb } from './db'

const TODAY = '2027-05-20'
const NOW = new Date('2027-05-20T04:00:00.000Z')
const facts = { selfIsDisabled: false, isCitizen: true }
const sp = '\u00A0'

let db: Db
let aina: string
let n = 0

interface Doc { vendor?: string | null, date?: string | null, total?: number | null, kind?: 'receipt' | 'income' | 'other' | 'transfer' | null, year?: number, fileName?: string, damaged?: boolean }
async function doc({ vendor = null, date = null, total = null, kind = 'receipt', year = 2026, fileName = `scan${n}.pdf`, damaged = false }: Doc = {}): Promise<string> {
  const [row] = await db.insert(documents).values({
    personId: aina, year, sha256: `hash-${n++}`, mime: 'application/pdf', sizeBytes: 1, fileName, kind, vendor, documentDate: date,
    totalSen: total === null ? null : RM(total), damagedAt: damaged ? NOW : null,
  }).returning({ id: documents.id })
  if (!row) throw new Error('no document')
  return row.id
}

interface Slip { employer: string, sourceId: string, gross?: number, pcb?: number | null, epf?: number | null, socso?: number | null }
async function slip(period: string, { employer, sourceId, gross = 7000, pcb = 317.5, epf = 770, socso = 41.65 }: Slip): Promise<string> {
  const id = await doc({ kind: 'income', fileName: `Slip Gaji ${period}.pdf` })
  const sen = (amount: number | null): number | null => amount === null ? null : RM(amount)
  await db.insert(documentPay).values({ documentId: id, form: 'payslip', period, year: 2026, employer, grossSen: sen(gross), pcbSen: sen(pcb), epfSen: sen(epf), socsoSen: sen(socso) })
  await db.insert(documentLinks).values({ documentId: id, sourceId })
  return id
}

const claim = (code: string, amount: number, over: Partial<Parameters<typeof addClaim>[1]> = {}) =>
  addClaim(db, { personId: aina, year: 2026, code, amountSen: RM(amount), claimant: null, status: 'confirmed', ...over })

const check = (over: Partial<CheckWith> = {}, year = 2026): Promise<Finding[]> => checkYear(db, aina, year, { today: TODAY, now: NOW, ...over })
const kinds = (findings: Finding[]): CheckKind[] => [...new Set(findings.map(f => f.kind))]

beforeAll(async () => { db = await testDb() })

async function person(): Promise<void> {
  await emptyTables(db)
  aina = (await addTaxpayer(db, { name: 'Aina', birthDate: '1990-05-01', gender: 'female' })).id
}

describe('a messy year', () => {
  let found: Finding[]
  let ids: Record<string, string>
  const one = (kind: CheckKind): Finding => {
    const [first, ...more] = found.filter(f => f.kind === kind)
    if (!first || more.length) throw new Error(`${kind}: ${more.length + (first ? 1 : 0)} findings`)
    return first
  }

  beforeAll(async () => {
    await person()
    // Answered for 2025 only, so 2026 carries them.
    await savePersonYear(db, aina, 2025, { maritalStatus: 'single', facts })
    await addClaim(db, { personId: aina, year: 2025, code: 'LIFESTYLE', amountSen: RM(300), claimant: 'self', status: 'confirmed' })

    const kejora = (await addSource(db, { personId: aina, kind: 'job', name: 'KEJORA TECH SDN BHD', startDate: '2024-03-01', monthlySen: RM(7000) })).id
    const lautan = (await addSource(db, { personId: aina, kind: 'job', name: 'Syarikat Lautan Biru', startDate: '2026-01-01', endDate: '2026-03-31', monthlySen: RM(4000) })).id
    const pelita = (await addSource(db, { personId: aina, kind: 'job', name: 'Restoran Nasi Kandar Pelita', startDate: '2026-06-01', endDate: '2026-08-31', monthlySen: RM(2000) })).id
    const grab = (await addSource(db, { personId: aina, kind: 'side', name: 'Grab driving', startDate: '2026-02-01' })).id
    const tuition = (await addSource(db, { personId: aina, kind: 'side', name: 'Tuisyen matematik 数学补习', startDate: '2026-01-01', isRegular: false, total: { year: 2026, totalSen: RM(12000) } })).id
    ids = { kejora, lautan, pelita, grab, tuition }

    // KEJORA: May, September and December are missing, March and July lack PCB, November was read twice with different EPF.
    for (const month of ['01', '02', '03', '04', '06', '07', '08', '10']) {
      await slip(`2026-${month}`, { employer: 'Kejora Tech Sdn. Bhd.', sourceId: kejora, pcb: month === '03' || month === '07' ? null : 317.5 })
    }
    await slip('2026-11', { employer: 'Kejora Tech Sdn. Bhd.', sourceId: kejora })
    await slip('2026-11', { employer: 'Kejora Tech Sdn. Bhd.', sourceId: kejora, epf: 700 })
    // Lautan Biru: every payslip is kept, and the EA form says something else.
    for (const month of ['01', '02', '03']) await slip(`2026-${month}`, { employer: 'SYARIKAT LAUTAN BIRU', sourceId: lautan, gross: 4000, pcb: 50, epf: 440, socso: 19.75 })
    await setSourceYear(db, lautan, 2026, { totalSen: RM(15000), pcbSen: RM(300), epfSen: RM(1320), socsoSen: RM(59.25) })

    // One dental bill kept twice, each copy with a claim.
    const dental = await doc({ vendor: 'KLINIK PERGIGIAN SENYUM', date: '2026-03-03', total: 180, fileName: 'IMG_2291.jpg' })
    await claim('MEDICAL_DENTAL', 180, { claimant: 'self', documentIds: [dental] })
    const dentalCopy = await doc({ vendor: 'Klinik Pergigian Senyum Sdn Bhd', date: '2026-03-03', total: 180, fileName: 'Invoice-0331.pdf' })
    await claim('MEDICAL_DENTAL', 180, { claimant: 'self', status: 'suggested', documentIds: [dentalCopy] })
    // A book receipt, and a photo of it dated the day after.
    await doc({ vendor: 'Popular Book Co. (M) Sdn Bhd', date: '2026-05-10', total: 89.9, fileName: 'popular.pdf' })
    await doc({ vendor: 'POPULAR BOOK CO', date: '2026-05-11', total: 89.9, fileName: 'IMG_3301.HEIC' })
    // Broadband typed in twice.
    await claim('LIFESTYLE', 250, { claimant: 'self', note: 'Broadband' })
    await claim('LIFESTYLE', 250, { claimant: 'self', note: 'broadband ' })

    // The gym, monthly, with May and August missing: over its limit.
    for (const month of ['01', '02', '03', '04', '06', '07', '09', '10', '11', '12']) {
      const bill = await doc({ vendor: 'FITNESS FIRST (M) SDN BHD', date: `2026-${month}-05`, total: 159, fileName: `FF-${month}.pdf` })
      await claim('LIFESTYLE_SPORTS', 159, { claimant: 'self', documentIds: [bill] })
    }
    // The phone bill: four claimed, two waiting, May missing.
    for (const month of ['01', '02', '03', '04']) {
      const bill = await doc({ vendor: 'Maxis Broadband Sdn Bhd', date: `2026-${month}-18`, total: 99, fileName: `maxis_${month}.pdf` })
      await claim('LIFESTYLE', 99, { claimant: 'self', documentIds: [bill] })
    }
    for (const month of ['06', '07']) await doc({ vendor: 'MAXIS BROADBAND SDN. BHD.', date: `2026-${month}-18`, total: 99, fileName: `maxis_${month}.pdf` })

    // Receipts nothing uses.
    await doc({ vendor: '百盛 PARKSON', date: '2026-09-09', total: 320, fileName: '微信图片_20260909.jpg' })
    await doc({ vendor: 'Kedai Buku Harapan', fileName: 'resit.jpg' })
    // Suggestions still waiting, one of them with nobody chosen.
    await claim('SSPN', 3000, { status: 'suggested', note: 'SSPN deposit' })
    const fees = await doc({ vendor: 'UNIVERSITI TERBUKA', date: '2026-02-14', total: 1200, fileName: 'yuran.pdf' })
    await claim('EDUCATION_SELF', 1200, { status: 'suggested', documentIds: [fees] })
    const shoes = await doc({ vendor: 'Decathlon', date: '2026-04-21', total: 200, fileName: 'decathlon.pdf' })
    await claim('LIFESTYLE_SPORTS', 200, { status: 'suggested', documentIds: [shoes] })
    // Confirmed, and it cannot count for someone single.
    await claim('MEDICAL_FERTILITY', 5000, { claimant: 'self', note: 'IVF' })

    await doc({ vendor: 'Guardian', date: '2026-08-08', total: 45, fileName: 'scan0007.pdf', damaged: true })
    await doc({ kind: null, fileName: 'WhatsApp Image 2026-07-01.jpeg' })
    await doc({ kind: null, fileName: 'doc (3).pdf' })
    await doc({ kind: 'income', fileName: 'payslip-locked.pdf' })
    // Money received that nobody has said the meaning of.
    await doc({ kind: 'transfer', vendor: 'CONTOSO DIGITAL SDN BHD', date: '2026-04-28', total: 464, fileName: 'CreditAdvice_0428.pdf' })
    await doc({ kind: 'transfer', vendor: 'Contoso Digital Sdn. Bhd.', date: '2026-05-27', total: 480.5, fileName: 'CreditAdvice_0527.pdf' })

    await db.insert(mailboxes).values([
      { personId: aina, address: 'aina@example.com', host: 'imap.example.com', encryptedPassword: 'x', since: '2026-01-01', problem: 'signIn', checkedAt: NOW },
      { personId: aina, address: 'aina.work@example.com', host: 'imap.example.com', encryptedPassword: 'x', since: '2026-01-01', checkedAt: new Date('2027-05-10T04:00:00.000Z') },
    ])
    found = await check({ backup: { state: 'late', finishedAt: '2027-05-10T02:00:00.000Z', offsite: 'off' } })
  })

  it('keeps more than thirty documents', async () => {
    expect((await db.select({ id: documents.id }).from(documents)).length).toBeGreaterThan(30)
  })

  it('says what to fix first', () => {
    expect(found.map(f => f.severity)).toEqual([...found.map(f => f.severity)].sort((a, b) => 'fix look fyi'.indexOf(a) - 'fix look fyi'.indexOf(b)))
    expect(found[0]?.severity).toBe('fix')
  })

  it('keeps every title to eight words and every finding with a way to solve it', () => {
    for (const f of found) {
      expect(f.title.split(' ').length, f.title).toBeLessThanOrEqual(8)
      expect(f.detail, f.kind).toMatch(/\.$/)
      expect(f.action.to, f.kind).toMatch(/^\//)
      expect(f.action.label, f.kind).not.toBe('')
    }
  })

  it('finds documents that may be kept twice, however each arrived', () => {
    expect(one('duplicateDocuments')).toMatchObject({
      severity: 'fix', title: 'Documents that may be kept twice', detail: '2 bills may be kept more than once, 4 files in all.',
      action: { label: 'Choose which to keep', to: '/records?show=needs' },
    })
    expect(one('duplicateDocuments').items.map(i => i.label).sort()).toEqual([
      `Klinik Pergigian Senyum Sdn Bhd, RM${sp}180`, `Klinik Pergigian Senyum Sdn Bhd, RM${sp}180`, `POPULAR BOOK CO, RM${sp}89.90`, `POPULAR BOOK CO, RM${sp}89.90`,
    ])
  })

  it('finds claims entered twice', () => {
    expect(one('duplicateClaims')).toMatchObject({
      severity: 'fix', title: 'Claims that may be entered twice',
      detail: `2 claims look the same as another one (same relief, amount and date), so RM${sp}430 may be counted twice.`, action: { to: '/year' },
    })
    expect(one('duplicateClaims').items).toHaveLength(4)
  })

  it('finds a month whose payslips disagree, and leaves them out of the duplicates', () => {
    expect(one('payslipsDisagree')).toMatchObject({
      severity: 'fix', title: 'Payslips that disagree', detail: 'KEJORA TECH SDN BHD: November has two payslips that disagree.', action: { to: '/records?show=payslips' },
    })
    expect(one('payslipsDisagree').items).toHaveLength(2)
  })

  it('finds the months with no payslip, for each employer', () => {
    expect(one('missingPayslips')).toMatchObject({
      severity: 'look', title: 'Payslips missing', detail: 'KEJORA TECH SDN BHD: no payslip for May, September and December (8 of 12 kept).',
      // A mailbox is connected, so the row opens a search of it for those months.
      items: [{ type: 'income', id: ids.kejora }], action: { label: 'Look in my email', to: `/emails?job=${ids.kejora}&months=2026-05,2026-09,2026-12` },
    })
  })

  it('finds a job with no payslips at all', () => {
    expect(one('noPayslips')).toMatchObject({ severity: 'fyi', title: 'Job with no payslips', detail: 'Restoran Nasi Kandar Pelita: no payslip is kept for any of its 3 months.' })
  })

  it('finds a figure that is on some payslips and not on others', () => {
    expect(one('payslipFiguresMissing')).toMatchObject({
      severity: 'look', title: 'Payslip figures missing', detail: 'KEJORA TECH SDN BHD: PCB is not on the payslips for March and July, but is on the others.',
    })
  })

  it('finds payslips that add up to something else than the EA form', () => {
    expect(one('payslipTotalsDiffer')).toMatchObject({
      severity: 'look', title: 'Payslips differ from recorded pay',
      detail: `Syarikat Lautan Biru: payslips show pay RM${sp}12,000 and PCB RM${sp}150; the EA form shows RM${sp}15,000 and RM${sp}300.`,
      action: { to: `/income#income-${ids.lautan}` },
    })
  })

  it('finds suggestions still waiting', () => {
    expect(one('suggestionsWaiting')).toMatchObject({
      severity: 'fix', title: 'Suggested claims not confirmed', detail: `4 suggested claims, RM${sp}4,580 in all, do not count until you confirm them.`, action: { to: '/' },
    })
  })

  it('finds claims with nobody chosen', () => {
    expect(one('whoUnanswered')).toMatchObject({
      severity: 'fix', title: 'Claims that need who they were for', detail: `1 claim, RM${sp}200, cannot count until you say who it was for.`,
    })
  })

  it('finds confirmed claims that count for nothing', () => {
    const f = one('claimsNotCounted')
    expect(f).toMatchObject({ severity: 'fix', title: 'Confirmed claims that count for nothing' })
    expect(f.detail).toMatch(new RegExp(`^1 confirmed claim, RM${sp}5,000, does not count: Fertility treatment counts only if .+\\.$`))
  })

  it('finds claims over a limit', () => {
    expect(one('overLimit')).toMatchObject({
      severity: 'fyi', title: 'Claims over a relief’s limit',
      detail: `Sports and gym: RM${sp}1,590 claimed against a limit of RM${sp}1,000, so RM${sp}590 does not count.`,
    })
  })

  it('finds unclaimed bills where the relief has room left', () => {
    expect(one('roomLeft')).toMatchObject({
      severity: 'look', title: 'Unclaimed bills with room left',
      detail: `2 Maxis Broadband Sdn Bhd bills, RM${sp}198 in all, are not claimed and Lifestyle has RM${sp}1,604 left.`, action: { to: '/records?show=needs' },
    })
    expect(one('roomLeft').items).toHaveLength(2)
  })

  it('finds receipts no claim uses, each counted once', () => {
    expect(one('unclaimedReceipts')).toMatchObject({ severity: 'look', title: 'Receipts with no claim', detail: `2 receipts, RM${sp}320 in all, are kept with no claim.` })
  })

  it('finds confirmed claims with no document', () => {
    expect(one('claimsWithoutDocument')).toMatchObject({
      severity: 'fyi', title: 'Claims with no document', detail: `3 confirmed claims, RM${sp}5,500 in all, have no receipt attached.`, action: { to: '/year' },
    })
  })

  it('finds a repeat bill with a month missing', () => {
    expect(found.filter(f => f.kind === 'repeatBillGap').map(f => f.detail)).toEqual([
      'FITNESS FIRST (M) SDN BHD: bills for 10 months, none for May and August.',
      'Maxis Broadband Sdn Bhd: bills for 6 months, none for May.',
    ])
    expect(found.find(f => f.kind === 'repeatBillGap')).toMatchObject({ severity: 'look', title: 'Repeat bill with a month missing', action: { to: '/add' } })
  })

  it('finds income with no amount, and side work not sorted', () => {
    expect(one('incomeAmountMissing')).toMatchObject({
      severity: 'fix', title: 'Income with no amount', detail: 'Grab driving has no amount for 2026, so it adds nothing to your income.',
      action: { to: `/income?change=payment&source=${ids.grab}` },
    })
    expect(one('sideWorkUnsorted')).toMatchObject({ severity: 'fix', detail: 'Grab driving: say how you are paid for it. That decides whether it is a job, a business on Form B, or other income on Form BE.' })
  })

  it('finds money received that nobody has sorted, and counts none of it', () => {
    expect(one('transfersUnsorted')).toMatchObject({
      severity: 'fix', title: 'Money received not sorted',
      detail: '2 transfers from Contoso Digital Sdn. Bhd., RM\u00A0944.50 in all: say whether they are income. Nothing is counted until you do.',
      action: { to: '/income#received' },
    })
    expect(one('transfersUnsorted').items).toHaveLength(2)
  })

  it('finds jobs whose EA form is not entered', () => {
    expect(one('eaMissing')).toMatchObject({
      severity: 'look', title: 'EA form not entered',
      detail: 'KEJORA TECH SDN BHD and Restoran Nasi Kandar Pelita: the 2026 figures are an estimate until the EA form is entered.',
    })
  })

  it('finds side income with nothing behind its total', () => {
    expect(one('sideIncomeNoRecords')).toMatchObject({
      severity: 'look', title: 'Side income with nothing to show', detail: `Tuisyen matematik 数学补习: RM${sp}12,000 is entered as one total, with no payments or documents.`,
    })
  })

  it('says jobs overlap, only for information', () => {
    const overlaps = found.filter(f => f.kind === 'overlappingJobs')
    expect(overlaps.map(f => f.severity)).toEqual(['fyi', 'fyi'])
    expect(overlaps[0]).toMatchObject({ title: 'Two jobs at the same time', detail: 'KEJORA TECH SDN BHD and Syarikat Lautan Biru overlap from 1 Jan 2026 to 31 Mar 2026.' })
  })

  it('finds details carried and not checked', () => {
    expect(one('detailsCarried')).toMatchObject({
      severity: 'look', title: 'Details copied from an earlier year', detail: 'Your details for 2026 were copied from 2025 and not checked.', action: { to: '/year#details' },
    })
  })

  it('finds a year not filed after its deadline, and the year before', () => {
    expect(found.filter(f => f.kind === 'notFiled')).toMatchObject([
      { severity: 'fix', title: 'Return not marked as filed', detail: 'Form BE or Form B for 2026 was due by 30 Apr 2027 and is not marked as filed.', action: { to: '/year#file' } },
      { severity: 'fix', detail: '2025 has confirmed claims and is not marked as filed.', action: { to: '/year#file', year: 2025 } },
    ])
  })

  it('finds files that cannot be opened or were never read', () => {
    expect(one('damagedFiles')).toMatchObject({ severity: 'fix', title: 'Files that no longer open', detail: '1 file is damaged and cannot be opened. Add it again.' })
    expect(one('documentsNotRead')).toMatchObject({
      severity: 'look', title: 'Documents not read or sorted', detail: '2 documents are not sorted and 1 pay document has no figures read.',
    })
  })

  it('finds a mailbox that is locked, and one not checked lately', () => {
    expect(found.filter(f => f.kind === 'mailboxProblem')).toMatchObject([
      { severity: 'fix', title: 'Email cannot be read', detail: 'Relio can no longer sign in to aina@example.com.', action: { to: '/settings#email' } },
      { severity: 'look', title: 'Email not checked lately', detail: 'aina.work@example.com was last checked on 10 May 2027.' },
    ])
  })

  it('finds a late backup', () => {
    expect(one('backupLate')).toMatchObject({ severity: 'look', title: 'Backups have stopped', detail: 'The last backup finished on 10 May 2027.', action: { to: '/settings#backup' } })
  })

  it('narrows to the kinds asked for', async () => {
    expect(kinds(await check({ only: ['missingPayslips', 'duplicateClaims'] }))).toEqual(['duplicateClaims', 'missingPayslips'])
  })

  it('changes nothing', async () => {
    const before = JSON.stringify(found)
    expect(JSON.stringify(await check({ backup: { state: 'late', finishedAt: '2027-05-10T02:00:00.000Z', offsite: 'off' } }))).toBe(before)
  })

  it('hits every kind but the ones that need another household, a filed year, an insurance statement or payslips with no job', () => {
    const other: CheckKind[] = ['payslipsNoJob', 'premiumsNotCounted', 'statementsNotChecked', 'couldBeFor', 'betterClaimedBySpouse', 'jobEndedNoIncome', 'filedChanged']
    expect(CHECK_KINDS.filter(k => !found.some(f => f.kind === k))).toEqual(CHECK_KINDS.filter(k => other.includes(k)))
  })
})

describe('other years', () => {
  beforeEach(person)

  it('finds nothing in a brand-new year', async () => {
    expect(await check()).toEqual([])
  })

  it('finds nothing in a clean year', async () => {
    await savePersonYear(db, aina, 2026, { maritalStatus: 'single', facts })
    const acme = (await addSource(db, { personId: aina, kind: 'job', name: 'Acme Sdn Bhd', startDate: '2024-01-01', monthlySen: RM(7000) })).id
    for (let month = 1; month <= 12; month++) await slip(`2026-${String(month).padStart(2, '0')}`, { employer: 'Acme Sdn Bhd', sourceId: acme })
    await setSourceYear(db, acme, 2026, { totalSen: RM(84000), pcbSen: RM(3810), epfSen: RM(9240), socsoSen: RM(499.8) })
    const bill = await doc({ vendor: 'Klinik Gigi Contoh', date: '2026-04-03', total: 120 })
    await claim('MEDICAL_DENTAL', 120, { claimant: 'self', documentIds: [bill] })
    await fileYear(db, { personId: aina, year: 2026, filedOn: '2027-03-01', type: 'separate' }, TODAY)
    expect(await check({ backup: { state: 'ok', finishedAt: '2027-05-20T02:00:00.000Z', offsite: 'off' } })).toEqual([])
  })

  it('says a year changed after it was filed', async () => {
    await savePersonYear(db, aina, 2026, { maritalStatus: 'single', facts })
    const acme = (await addSource(db, { personId: aina, kind: 'job', name: 'Acme', startDate: '2024-01-01', monthlySen: RM(7000) })).id
    await setSourceYear(db, acme, 2026, { totalSen: RM(84000), pcbSen: RM(3810), epfSen: RM(9240), socsoSen: RM(499.8) })
    await fileYear(db, { personId: aina, year: 2026, filedOn: '2027-03-01', type: 'separate' }, TODAY)
    await claim('SSPN', 500)
    expect((await check()).find(f => f.kind === 'filedChanged')).toMatchObject({
      severity: 'look', title: 'Records changed after filing', detail: 'Your 2026 records no longer match what you filed on 1 Mar 2027.', action: { to: '/year#file' },
    })
  })

  it('asks for the answers a year with income still lacks', async () => {
    await addSource(db, { personId: aina, kind: 'job', name: 'Acme', startDate: '2026-01-01', monthlySen: RM(7000) })
    const found = await check({ today: '2026-06-15' })
    expect(found.find(f => f.kind === 'questionsUnanswered')).toMatchObject({ severity: 'fix', title: 'Questions not answered', action: { to: '/year#details' } })
    expect(found.find(f => f.kind === 'questionsUnanswered')?.detail).toMatch(/^\d+ questions? about 2026 (is|are) not answered, which can hold back a relief\.$/)
    // The year is still running: nothing is due, and this month's payslip is not missing.
    expect(kinds(found)).not.toContain('notFiled')
    expect(kinds(found)).not.toContain('eaMissing')
  })

  it('says a job ended with no income after it', async () => {
    await savePersonYear(db, aina, 2026, { maritalStatus: 'single', facts })
    await addSource(db, { personId: aina, kind: 'job', name: 'Acme', startDate: '2024-01-01', endDate: '2026-05-31', monthlySen: RM(7000) })
    expect((await check({ today: '2026-09-01' })).find(f => f.kind === 'jobEndedNoIncome')).toMatchObject({
      severity: 'look', title: 'No income after a job ended', detail: 'Acme ended on 31 May 2026 and nothing is recorded after it.', action: { to: '/income?change=add' },
    })
    // Not yet a gap a month after.
    expect(kinds(await check({ today: '2026-06-20' }))).not.toContain('jobEndedNoIncome')
    await addSource(db, { personId: aina, kind: 'side', name: 'Kedai kek', startDate: '2026-07-01', isRegular: true, total: { year: 2026, totalSen: RM(9000) } })
    expect(kinds(await check({ today: '2026-09-01' }))).not.toContain('jobEndedNoIncome')
  })

  it('says missing payslips are only for information once the EA form is in', async () => {
    await savePersonYear(db, aina, 2026, { maritalStatus: 'single', facts })
    const acme = (await addSource(db, { personId: aina, kind: 'job', name: 'Acme', startDate: '2024-01-01', monthlySen: RM(7000) })).id
    await setSourceYear(db, acme, 2026, { totalSen: RM(84000), pcbSen: RM(3810), epfSen: RM(9240), socsoSen: RM(499.8) })
    for (const month of ['01', '02', '04']) await slip(`2026-${month}`, { employer: 'Acme', sourceId: acme })
    expect((await check()).find(f => f.kind === 'missingPayslips')).toMatchObject({ severity: 'fyi', detail: expect.stringContaining('no payslip for March, May, June') })
  })

  it('says claims were answered before a spouse was possible, and which relief the spouse should claim', async () => {
    await savePersonYear(db, aina, 2026, { maritalStatus: 'single', facts })
    await addSource(db, { personId: aina, kind: 'job', name: 'Acme', startDate: '2024-01-01', monthlySen: RM(3400) })
    await claim('LIFESTYLE', 40)
    await claim('SSPN', 8000)
    const badrul = (await addTaxpayer(db, { name: 'Badrul', birthDate: '1988-05-01', gender: 'male', spouseOf: aina, marriedSince: 2026 })).id
    const together = { ...facts, livedWithSpouseAllYear: true }
    await savePersonYear(db, aina, 2026, { maritalStatus: 'married', facts: together })
    await savePersonYear(db, badrul, 2026, { maritalStatus: 'married', facts: together })
    await addSource(db, { personId: badrul, kind: 'job', name: 'Bina Jaya', startDate: '2020-01-01', monthlySen: RM(12500) })
    const found = await check({ today: '2026-06-15' })
    expect(found.find(f => f.kind === 'couldBeFor')).toMatchObject({
      severity: 'look', title: 'Claims from before your family changed', detail: '1 confirmed claim was answered “Me” before you had a spouse or child. Check who it was for.', action: { to: '/year' },
    })
    expect(found.find(f => f.kind === 'betterClaimedBySpouse')).toMatchObject({ severity: 'look', title: 'A relief your spouse should claim', action: { to: '/year' } })
    expect(found.find(f => f.kind === 'betterClaimedBySpouse')?.detail).toMatch(/^SSPN education savings would save RM\u00A0[\d,.]+ more tax if Badrul claimed it\.$/)
  })
})

describe('limits inside a relief', () => {
  beforeEach(async () => {
    await person()
    await savePersonYear(db, aina, 2026, { maritalStatus: 'single', facts })
    await addSource(db, { personId: aina, kind: 'job', name: 'Acme', startDate: '2024-01-01', monthlySen: RM(7000) })
  })
  const details = async (kind: CheckKind): Promise<string[]> => (await check({ only: [kind] })).map(f => f.detail)
  /** Three bills of one clinic claimed one way, and two more that nobody claimed. */
  async function clinic(code: string, each: number): Promise<void> {
    for (const month of ['01', '02', '03']) await claim(code, each, { claimant: 'self', documentIds: [await doc({ vendor: 'Klinik Gigi Contoh', date: `2026-${month}-07`, total: each })] })
    for (const month of ['04', '05']) await doc({ vendor: 'KLINIK GIGI CONTOH', date: `2026-${month}-07`, total: each })
  }

  it('names the part that is over, and the relief it is inside, though the relief itself has room', async () => {
    await claim('MEDICAL_DENTAL', 1350, { claimant: 'self' })
    const [over, ...more] = (await check({ only: ['overLimit'] }))
    expect(more).toEqual([])
    expect(over).toMatchObject({
      severity: 'fyi', title: 'Claims over a relief’s limit',
      detail: `Dental check-up and treatment: RM${sp}1,350 claimed against a limit of RM${sp}1,000 inside Medical expenses, so RM${sp}350 does not count.`,
    })
    expect(over?.items).toHaveLength(1)
  })

  it('says each part that is over, and the relief only for what the parts did not already lose', async () => {
    await claim('MEDICAL_SERIOUS', 9500, { claimant: 'self' })
    await claim('MEDICAL_DENTAL', 1350, { claimant: 'self' })
    await claim('MEDICAL_CHECKUP', 1200, { claimant: 'self' })
    await claim('LIFESTYLE', 3000, { claimant: 'self' })
    expect(await details('overLimit')).toEqual([
      `Dental check-up and treatment: RM${sp}1,350 claimed against a limit of RM${sp}1,000 inside Medical expenses, so RM${sp}350 does not count.`,
      `Check-ups, tests and mental health: RM${sp}1,200 claimed against a limit of RM${sp}1,000 inside Medical expenses, so RM${sp}200 does not count.`,
      `Medical expenses: RM${sp}12,050 claimed against a limit of RM${sp}10,000, so RM${sp}1,500 more does not count.`,
      `Lifestyle: RM${sp}3,000 claimed against a limit of RM${sp}2,500, so RM${sp}500 does not count.`,
    ])
  })

  it('says a relief is over when only the parts inside it were claimed', async () => {
    // A composter counts in 2025 without asking about earlier years.
    await savePersonYear(db, aina, 2025, { maritalStatus: 'single', facts })
    for (const [code, amount] of [['EV_CHARGER', 2000], ['FOOD_COMPOSTER', 1500]] as const) await addClaim(db, { personId: aina, year: 2025, code, amountSen: RM(amount), claimant: null, status: 'confirmed' })
    const [over, ...more] = (await check({ only: ['overLimit'] }, 2025))
    expect(more).toEqual([])
    expect(over?.detail).toBe(`EV charging and home equipment: RM${sp}3,500 claimed against a limit of RM${sp}2,500, so RM${sp}1,000 does not count.`)
    expect(over?.items.map(i => i.label)).toEqual([`EV charger, RM${sp}2,000`, `Food waste composter, RM${sp}1,500`])
  })

  it('gives the room of the part a bill belongs to, never the room of the whole relief', async () => {
    await clinic('MEDICAL_DENTAL', 120)
    expect(await details('roomLeft')).toEqual([
      `2 Klinik Gigi Contoh bills, RM${sp}240 in all, are not claimed and Dental check-up and treatment has RM${sp}640 left inside Medical expenses.`,
    ])
  })

  it('gives a part no more room than the relief it is inside has', async () => {
    await clinic('MEDICAL_DENTAL', 120)
    await claim('MEDICAL_SERIOUS', 9500, { claimant: 'self' })
    expect(await details('roomLeft')).toEqual([
      `2 Klinik Gigi Contoh bills, RM${sp}240 in all, are not claimed and Dental check-up and treatment has RM${sp}140 left inside Medical expenses.`,
    ])
  })

  it('says nothing about room when the part is full, however much the relief has left', async () => {
    await clinic('MEDICAL_DENTAL', 400)
    expect(await details('roomLeft')).toEqual([])
  })

  it('says a relief’s room is overall when parts inside it have their own limits', async () => {
    await clinic('MEDICAL_SERIOUS', 120)
    expect(await details('roomLeft')).toEqual([
      `2 Klinik Gigi Contoh bills, RM${sp}240 in all, are not claimed and Medical expenses has RM${sp}9,640 left overall, with limits inside.`,
    ])
  })
})

describe('how findings are shown', () => {
  const f = (kind: CheckKind, severity: Finding['severity']) => ({ kind, severity })

  it('groups them under what to do about them, and counts each', () => {
    const list = [f('duplicateDocuments', 'fix'), f('missingPayslips', 'look'), f('overlappingJobs', 'fyi'), f('eaMissing', 'look')]
    expect(checkGroups(list).map(g => [g.heading, g.findings.length])).toEqual([['Fix first', 1], ['Worth a look', 2], ['Good to know', 1]])
    expect(checkGroups([f('overlappingJobs', 'fyi')]).map(g => g.heading)).toEqual(['Good to know'])
    expect(checksSummary(list)).toBe('1 to fix · 2 to look at · 1 to know')
  })
})
