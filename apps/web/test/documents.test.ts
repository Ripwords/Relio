import { createHash, randomUUID } from 'node:crypto'
import { mkdtemp, readFile, readdir, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { unzipSync, strFromU8 } from 'fflate'
import { PGlite } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/pglite'
import { migrate } from 'drizzle-orm/pglite/migrator'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '../db/client'
import * as schema from '../db/schema'
import { claims, deletionLog, documentDistinct, documentLinks, documentPay, documents } from '../db/schema'
import { addClaim, claimsIn, confirmClaim } from '../server/services/claims'
import {
  binDocument, binDuplicate, checkDocuments, findDocument, forgetDistinct, linkToClaim, listDocuments, markDistinct, openDocument, purgeDocuments, restoreDocument, restoreDuplicate,
  saveDetails, setDistinct, saveDocument, updateDocument, type Vault,
} from '../server/services/documents'
import { exportYear } from '../server/services/export'
import { fileYear } from '../server/services/filing'
import { addSource } from '../server/services/income'
import { addChild, addTaxpayer, savePersonYear } from '../server/services/people'
import { saveChange } from '../server/services/rule-edits'
import { addHold, answerReview, releaseHold, retentionOf, reviewDue } from '../server/services/retention'
import { claimNames, yearView } from '../server/services/year'
import { copyPicks } from '../app/utils/records'
import { BIN_AT_ONCE, pairOf } from '../shared/duplicates'
import { RM, emptyTables, testDb } from './db'
import { pdfText } from '../server/lib/pdf-text'

let db: Db
let vault: Vault
let person: string
const roots: string[] = []
const DAY = 86_400_000

beforeAll(async () => { db = await testDb() })
beforeEach(async () => {
  await emptyTables(db)
  const root = await mkdtemp(join(tmpdir(), 'relio-test-'))
  roots.push(root)
  vault = { dir: join(root, 'documents'), key: 'k'.repeat(32), backupRunningFile: join(root, 'running') }
  person = (await addTaxpayer(db, { name: 'Aina', birthDate: '1990-05-01', gender: 'female' })).id
})
afterAll(() => Promise.all(roots.map(r => rm(r, { recursive: true, force: true }))))

const png = (seed: string): Buffer => Buffer.concat([Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]), Buffer.from(seed)])
const save = (seed: string, year = 2026) => saveDocument(db, vault, { personId: person, year, fileName: `${seed}.png`, bytes: png(seed) })
const sha = (b: Uint8Array): string => createHash('sha256').update(b).digest('hex')

async function filed(year: number, filedOn: string): Promise<void> {
  await savePersonYear(db, person, year, { maritalStatus: 'single' })
  await fileYear(db, { personId: person, year, filedOn, type: 'separate' }, '2040-01-01')
}

describe('storing', () => {
  it('keeps the exact bytes, encrypted on disk, under their hash', async () => {
    const { id } = await save('receipt from the dentist')
    const [name] = await readdir(vault.dir)
    expect(name).toBe(sha(png('receipt from the dentist')))
    expect((await readFile(join(vault.dir, name ?? ''))).includes('dentist')).toBe(false)
    expect((await openDocument(db, vault, id)).bytes.equals(png('receipt from the dentist'))).toBe(true)
  })

  it('keeps one copy when the same file arrives twice, even at once', async () => {
    const results = await Promise.all([save('same'), save('same'), save('same')])
    expect(new Set(results.map(r => r.id)).size).toBe(1)
    expect(results.filter(r => !r.duplicate)).toHaveLength(1)
    expect(await db.select().from(documents)).toHaveLength(1)
    expect(await readdir(vault.dir)).toHaveLength(1)
  })

  it('refuses a file that is not what it says, before storing anything', async () => {
    const bytes = Buffer.from('<html><script>alert(1)</script></html>')
    await expect(saveDocument(db, vault, { personId: person, year: 2026, fileName: 'receipt.png', bytes })).rejects.toThrow(/photo or PDF/)
    await expect(saveDocument(db, vault, { personId: person, year: 2026, fileName: 'a.png', bytes: Buffer.alloc(0) })).rejects.toThrow()
    expect(await db.select().from(documents)).toHaveLength(0)
    expect(await readdir(vault.dir).catch(() => [])).toEqual([])
  })

  it('finds text read from a document without storing it readable', async () => {
    const { id } = await save('one')
    await save('two')
    await updateDocument(db, vault, id, { readText: 'Klinik Pergigian Sentosa', vendor: 'Sentosa', documentDate: '2026-03-01' })
    expect((await db.select().from(documents)).some(d => d.readText?.includes('Klinik'))).toBe(false)
    expect((await listDocuments(db, vault, { personId: person, search: 'pergigian' })).map(d => d.id)).toEqual([id])
    expect((await listDocuments(db, vault, { personId: person, search: 'SENTOSA' })).map(d => d.id)).toEqual([id])
    expect(await listDocuments(db, vault, { personId: person, search: 'dentist' })).toEqual([])
  })

  it('finds a document by the amount and the relief its row shows', async () => {
    const { id } = await save('gym')
    await save('other')
    await updateDocument(db, vault, id, { totalSen: RM(2699) })
    await addClaim(db, { personId: person, year: 2026, code: 'LIFESTYLE_SPORTS', amountSen: RM(2699), claimant: 'self', status: 'confirmed', documentIds: [id] })
    for (const search of ['2,699', '2699', 'gym']) expect((await listDocuments(db, vault, { personId: person, search })).map(d => d.id)).toEqual([id])
  })

  it('finds a document by the name the person gave its relief', async () => {
    const { id } = await save('desk')
    const { target } = await saveChange(db, 2026, { action: 'add', parent: null, fields: { kind: 'relief', name: 'Home office', limit: { kind: 'fixed', sen: RM(500) }, covers: null, notes: null, claimants: null, conditions: [] } })
    await addClaim(db, { personId: person, year: 2026, code: target, amountSen: RM(300), claimant: 'self', status: 'confirmed', documentIds: [id] })
    expect((await listDocuments(db, vault, { personId: person, search: 'home office' })).map(d => d.id)).toEqual([id])
  })

  it('lists the pay figures kept for an income document, and for nothing else', async () => {
    const [slip, ea, shop] = [(await save('slip')).id, (await save('ea')).id, (await save('shop')).id]
    await save('unread')
    for (const id of [slip, ea]) await updateDocument(db, vault, id, { kind: 'income' })
    await updateDocument(db, vault, shop, { kind: 'receipt' })
    const figures = { year: 2026, employer: 'Contoso Sdn Bhd', grossSen: RM(7000), pcbSen: RM(317.5), epfSen: RM(770), socsoSen: null, basicSen: null, employerTaxNo: null, employerEpfNo: null, detailsRead: false, typed: false }
    await db.insert(documentPay).values([
      { documentId: slip, form: 'payslip', period: '2026-03', ...figures },
      { documentId: ea, form: 'EA', period: null, ...figures, grossSen: RM(84_000) },
      // Read as a payslip before the person said it was a receipt.
      { documentId: shop, form: 'payslip', period: '2026-03', ...figures },
    ])
    const listed = await listDocuments(db, vault, { personId: person, year: 2026 })
    expect(Object.fromEntries(listed.map(d => [d.fileName, d.pay]))).toEqual({
      'slip.png': { form: 'payslip', period: '2026-03', ...figures },
      'ea.png': { form: 'EA', period: null, ...figures, grossSen: RM(84_000) },
      'shop.png': null,
      'unread.png': null,
    })
  })

  it('says what each document is, which reliefs it is used for and who issued it', async () => {
    const ids: Record<string, string> = {}
    for (const name of ['slip', 'ea', 'tax', 'claimed', 'waiting', 'unused', 'kept', 'new', 'broken', 'spare', 'misc', 'notice', 'refund']) ids[name] = (await save(name)).id
    const of = (name: string): string => ids[name] ?? ''
    const set = (name: string, patch: Parameters<typeof updateDocument>[3]) => updateDocument(db, vault, of(name), patch)
    await set('slip', { kind: 'income', vendor: 'Contoso Sdn Bhd' })
    await set('ea', { kind: 'income' })
    await db.insert(documentPay).values({ documentId: of('ea'), form: 'EA', period: null, year: 2026, employer: 'CONTOSO SDN. BHD. (12345-A)', grossSen: RM(84_000), pcbSen: null, epfSen: null, socsoSen: null })
    await set('tax', { kind: 'tax', vendor: 'Lembaga Hasil Dalam Negeri (Malaysia)', totalSen: RM(317.5) })
    await set('claimed', { vendor: 'Contoso Sdn Bhd' })
    await addClaim(db, { personId: person, year: 2026, code: 'LIFESTYLE', amountSen: RM(10), claimant: 'self', status: 'confirmed', documentIds: [of('claimed')] })
    await addClaim(db, { personId: person, year: 2026, code: 'LIFESTYLE_SPORTS', amountSen: RM(20), claimant: 'self', status: 'confirmed', documentIds: [of('claimed')] })
    await addClaim(db, { personId: person, year: 2026, code: 'LIFESTYLE', amountSen: RM(5), claimant: 'self', status: 'confirmed', documentIds: [of('claimed')] })
    await addClaim(db, { personId: person, year: 2026, code: 'MEDICAL_DENTAL', amountSen: RM(30), claimant: 'self', status: 'suggested', documentIds: [of('waiting')] })
    await set('unused', { kind: 'receipt', vendor: 'LHDN' })
    await set('kept', { kind: 'other', vendor: 'lhdn' })
    await set('spare', { kind: 'receipt' })
    await set('misc', { kind: 'other', vendor: 'Telco Mobile' })
    // Nobody sorted this one. The tax office sent it, which says what it is.
    await set('notice', { vendor: 'HASiL' })
    await set('refund', { kind: 'receipt', vendor: 'LHDN Malaysia' })
    await addClaim(db, { personId: person, year: 2026, code: 'LIFESTYLE', amountSen: RM(1), claimant: 'self', status: 'confirmed', documentIds: [of('refund')] })
    await writeFile(join(vault.dir, sha(png('broken'))), 'not the file')
    await checkDocuments(db, vault)

    const listed = Object.fromEntries((await listDocuments(db, vault, { personId: person, year: 2026 })).map(d => [d.fileName.replace('.png', ''), d]))
    expect(Object.fromEntries(Object.entries(listed).map(([name, d]) => [name, d.role]))).toEqual({
      slip: 'payslip', ea: 'ea', tax: 'taxPayment', claimed: 'claimed', waiting: 'toConfirm', unused: 'unusedReceipt', kept: 'taxPayment', new: 'unsorted', broken: 'damaged',
      spare: 'unusedReceipt', misc: 'other', notice: 'taxPayment', refund: 'claimed',
    })
    expect(Object.values(listed).flatMap(d => d.duplicateOf)).toEqual([])
    const names = new Map((await claimNames(db, 2026)))
    expect(listed.claimed?.reliefs).toEqual([{ code: 'LIFESTYLE', name: names.get('LIFESTYLE') }, { code: 'LIFESTYLE_SPORTS', name: names.get('LIFESTYLE_SPORTS') }])
    expect(listed.waiting?.reliefs).toEqual([{ code: 'MEDICAL_DENTAL', name: names.get('MEDICAL_DENTAL') }])
    expect([listed.tax?.reliefs, listed.new?.reliefs]).toEqual([[], []])
    // One issuer however it is spelled, shown the way most of its documents spell it. An EA form is from the employer on it.
    const contoso = { key: 'contoso', name: 'Contoso Sdn Bhd' }
    expect([listed.slip?.issuer, listed.ea?.issuer, listed.claimed?.issuer]).toEqual([contoso, contoso, contoso])
    expect(new Set([listed.tax?.issuer?.key, listed.unused?.issuer?.key, listed.kept?.issuer?.key])).toEqual(new Set(['lhdn']))
    expect(listed.tax?.issuer?.name).toBe(listed.unused?.issuer?.name)
    expect([listed.new?.issuer, listed.waiting?.issuer]).toEqual([null, null])
    // Home names what is still to sort the same way, so it is told who it is from and how much it is for.
    await set('new', { vendor: 'Telco Mobile', totalSen: RM(25) })
    const { unsorted } = await yearView(db, person, 2026, '2026-12-25')
    expect(unsorted).toContainEqual({ id: of('new'), fileName: 'new.png', vendor: 'Telco Mobile', totalSen: RM(25), damaged: false })
    // What the tax office sent is not asked about there either.
    expect(unsorted.map(u => u.id)).not.toContain(of('notice'))
  })

  it('names the relief a person added themselves', async () => {
    const { id } = await save('desk')
    const { target } = await saveChange(db, 2026, { action: 'add', parent: null, fields: { kind: 'relief', name: 'Home office', limit: { kind: 'fixed', sen: RM(500) }, covers: null, notes: null, claimants: null, conditions: [] } })
    await addClaim(db, { personId: person, year: 2026, code: target, amountSen: RM(300), claimant: 'self', status: 'confirmed', documentIds: [id] })
    expect((await listDocuments(db, vault, { personId: person, year: 2026 }))[0]?.reliefs).toEqual([{ code: target, name: 'Home office' }])
  })
})

describe('the same bill kept twice', () => {
  const bill = { vendor: 'Telco Mobile Sdn Bhd', documentDate: '2026-03-12', totalSen: RM(25) }
  /** A bill kept as the PDF from an email and as a photo of the paper, and another bill. */
  async function copies(): Promise<{ pdf: string, photo: string, other: string }> {
    const [pdf, photo, other] = [(await save('from the email')).id, (await save('photo of the paper')).id, (await save('another bill')).id]
    await updateDocument(db, vault, pdf, { kind: 'receipt', ...bill })
    await updateDocument(db, vault, photo, { ...bill, vendor: 'TELCO MOBILE SDN. BHD. (12345-A)', documentDate: '2026-03-13' })
    await updateDocument(db, vault, other, { kind: 'receipt', ...bill, documentDate: '2026-04-12' })
    return { pdf, photo, other }
  }
  const pairs = async (binned = false) => Object.fromEntries((await listDocuments(db, vault, { personId: person, year: 2026, binned })).map(d => [d.id, d.duplicateOf]))
  const suggest = (documentIds: string[], status: 'suggested' | 'confirmed' = 'suggested', amountSen = RM(25)) =>
    addClaim(db, { personId: person, year: 2026, code: 'LIFESTYLE', amountSen, claimant: 'self', status, documentIds })
  /** Everything a resolved duplicate can change. */
  const state = async () => ({
    claims: await db.select().from(claims).orderBy(claims.id),
    links: (await db.select({ documentId: documentLinks.documentId, claimId: documentLinks.claimId }).from(documentLinks)).sort((x, y) => `${x.documentId}${x.claimId}` < `${y.documentId}${y.claimId}` ? -1 : 1),
    documents: await db.select().from(documents).orderBy(documents.id),
    distinct: await db.select().from(documentDistinct),
  })
  /** What the page sends back is what it was sent, as text. */
  const sent = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T

  it('says which listed documents look like the same bill, and leaves each what it was', async () => {
    const { pdf, photo, other } = await copies()
    expect(await pairs()).toEqual({ [pdf]: [photo], [photo]: [pdf], [other]: [] })
    const listed = await listDocuments(db, vault, { personId: person, year: 2026 })
    expect(listed.find(d => d.id === pdf)?.role).toBe('unusedReceipt')
    expect(listed.find(d => d.id === photo)?.role).toBe('unsorted')
  })

  it('reads the text inside a document only for a search, and only of the documents nothing else settles', async () => {
    const logged: string[] = []
    const watched: Db = drizzle(new PGlite(), { schema, logger: { logQuery: query => logged.push(query) } })
    await migrate(watched, { migrationsFolder: './db/migrations' })
    const owner = (await addTaxpayer(watched, { name: 'Aina', birthDate: '1990-05-01', gender: 'female' })).id
    const add = async (text: string, readText: string, year = 2026) => {
      const { id } = await saveDocument(watched, vault, { personId: owner, year, fileName: `${text}.png`, bytes: png(text) })
      await updateDocument(watched, vault, id, { readText })
      return id
    }
    const [dental, gym, old] = [await add('scan-1', 'Klinik Pergigian Sentosa'), await add('gym-membership', 'annual fee'), await add('scan-2', 'Klinik Pergigian Sentosa', 2025)]
    // What cannot be decrypted is in nobody's way until its text is searched.
    await watched.update(documents).set({ readText: 'not what the vault wrote' }).where(eq(documents.id, gym))
    const textReads = async <T>(run: () => Promise<T>): Promise<{ result: T, reads: number }> => {
      logged.length = 0
      const result = await run()
      return { result, reads: logged.filter(query => query.includes('"read_text"')).length }
    }
    const ids = (items: { id: string }[]) => items.map(d => d.id).sort()

    const listed = await textReads(() => listDocuments(watched, vault, { personId: owner, year: 2026 }))
    expect([ids(listed.result), listed.reads]).toEqual([[dental, gym].sort(), 0])
    const one = await textReads(() => findDocument(watched, gym))
    expect([one.result?.item.id, one.reads]).toEqual([gym, 0])
    expect((await textReads(() => yearView(watched, owner, 2026, '2026-12-25'))).reads).toBe(0)

    // Its file name settles it, so its own text is left alone, undecryptable or not. The others are read in one go.
    const named = await textReads(() => listDocuments(watched, vault, { personId: owner, search: 'GYM' }))
    expect([ids(named.result), named.reads]).toEqual([[gym], 1])
    await watched.update(documents).set({ readText: null }).where(eq(documents.id, gym))
    // Every year is searched, in one read of the text.
    logged.length = 0
    expect(ids(await listDocuments(watched, vault, { personId: owner, search: 'pergigian scan' }))).toEqual([dental, old].sort())
    expect(logged.filter(query => query.includes('"read_text"'))).toHaveLength(1)
    expect(await listDocuments(watched, vault, { personId: owner, search: 'pergigian', year: 2025 })).toHaveLength(1)
  })

  it('names the other copy whatever is searched for, so a search that finds one copy still shows its notice', async () => {
    const { pdf, photo } = await copies()
    await updateDocument(db, vault, pdf, { readText: 'reference 778899' })
    const found = await listDocuments(db, vault, { personId: person, search: '778899' })
    expect(found.map(d => [d.id, d.duplicateOf])).toEqual([[pdf, [photo]]])
    // The year agrees, so a claim that cannot be confirmed always has a notice to settle it in.
    const waiting = await suggest([pdf])
    expect((await yearView(db, person, 2026, '2026-12-25')).claims.find(c => c.id === waiting.id)?.keptTwice).toBe(pdf)
  })

  describe('two statements from one insurer with the same date and total', () => {
    const paper = { kind: 'receipt' as const, vendor: 'Contoh Life Berhad', documentDate: '2026-12-31', totalSen: RM(2400) }
    const statement = async (name: string, over: { reference?: string } = {}): Promise<string> => {
      const { id } = await save(name)
      await updateDocument(db, vault, id, { ...paper, ...over })
      return id
    }
    const premium = (documentId: string, code: string, amountSen: number) =>
      addClaim(db, { personId: person, year: 2026, code, amountSen, claimant: 'self', status: 'suggested', documentIds: [documentId] })
    const flagged = async () => (await yearView(db, person, 2026, '2026-12-31')).claims.filter(c => c.keptTwice).length

    it('are two policies when their premiums are split differently: nothing is asked, and each claim confirms in one go', async () => {
      const [first, second] = [await statement('policy one'), await statement('policy two')]
      // Before anything is claimed from them, nothing tells them apart.
      expect(await pairs()).toEqual({ [first]: [second], [second]: [first] })
      const made = [
        await premium(first, 'LIFE_INSURANCE', RM(900.1)), await premium(first, 'INSURANCE_EDU_MEDICAL', RM(1499.9)),
        await premium(second, 'INSURANCE_EDU_MEDICAL', RM(1100.4)), await premium(second, 'INSURANCE_EDU_MEDICAL', RM(1299.6)),
      ]
      expect(await pairs()).toEqual({ [first]: [], [second]: [] })
      expect(await flagged()).toBe(0)
      for (const claim of made) await confirmClaim(db, claim.id)
      // Confirmed claims say the same as suggested ones.
      expect(await pairs()).toEqual({ [first]: [], [second]: [] })
      expect((await db.select().from(claims)).map(c => c.status)).toEqual(['confirmed', 'confirmed', 'confirmed', 'confirmed'])
    })

    it('are one statement kept twice when both are split the same way, and both of its claims wait', async () => {
      const [pdf, photo] = [await statement('from the email'), await statement('photo of the paper')]
      const made = []
      for (const id of [pdf, photo]) made.push(await premium(id, 'LIFE_INSURANCE', RM(900.1)), await premium(id, 'INSURANCE_EDU_MEDICAL', RM(1499.9)))
      expect(await pairs()).toEqual({ [pdf]: [photo], [photo]: [pdf] })
      expect(await flagged()).toBe(4)
      await expect(confirmClaim(db, made[0]?.id ?? '')).rejects.toMatchObject({ statusCode: 409 })
    })

    it('are two papers when each prints its own number, and one paper when the number is the same or only one was read', async () => {
      const [first, second, unread] = [await statement('policy one', { reference: 'CL-550012' }), await statement('policy two', { reference: 'CL-550047' }), await statement('photo')]
      const found = await pairs()
      expect([found[first], found[second], [...found[unread] ?? []].sort()]).toEqual([[unread], [unread], [first, second].sort()])
      await updateDocument(db, vault, second, { reference: 'cl 550012' })
      expect(Object.values(await pairs()).map(copies => copies.length)).toEqual([2, 2, 2])
    })
  })

  it('compares a copy filed under another year too: the list, the year and confirming all say the same', async () => {
    const [pdf, photo] = [(await save('december bill, from the email', 2025)).id, (await save('its photo, added in january', 2026)).id]
    for (const id of [pdf, photo]) await updateDocument(db, vault, id, { kind: 'receipt', vendor: 'Telco Mobile Sdn Bhd', documentDate: '2025-12-30', totalSen: RM(25) })
    const inYear = async (year: number) => Object.fromEntries((await listDocuments(db, vault, { personId: person, year })).map(d => [d.id, d.duplicateOf]))
    expect(await inYear(2025)).toEqual({ [pdf]: [photo] })
    expect(await inYear(2026)).toEqual({ [photo]: [pdf] })
    const [early, late] = [await addClaim(db, { personId: person, year: 2025, code: 'LIFESTYLE', amountSen: RM(25), claimant: 'self', status: 'suggested', documentIds: [pdf] }), await suggest([photo])]
    expect((await yearView(db, person, 2025, '2026-12-25')).claims.find(c => c.id === early.id)?.keptTwice).toBe(pdf)
    expect((await yearView(db, person, 2026, '2026-12-25')).claims.find(c => c.id === late.id)?.keptTwice).toBe(photo)
    await expect(confirmClaim(db, early.id)).rejects.toMatchObject({ statusCode: 409 })
    await expect(confirmClaim(db, late.id)).rejects.toMatchObject({ statusCode: 409 })
    // Someone else's copy of the same bill is never one.
    const spouse = (await addTaxpayer(db, { name: 'Badrul', birthDate: '1988-01-01', gender: 'male' })).id
    await saveDetails(db, vault, photo, { personId: spouse })
    expect(await inYear(2025)).toEqual({ [pdf]: [] })
    await confirmClaim(db, early.id)
  })

  it('finds one document wherever it is filed, with its copies, in the bin too, and says nothing of one that is gone', async () => {
    const { pdf, photo } = await copies()
    const old = (await save('last year', 2025)).id
    expect(await findDocument(db, old)).toMatchObject({ personId: person, item: { id: old, year: 2025, binnedAt: null, duplicateOf: [] } })
    expect((await findDocument(db, pdf))?.item.duplicateOf).toEqual([photo])
    await binDocument(db, old)
    expect((await findDocument(db, old))?.item.binnedAt).not.toBeNull()
    expect(await findDocument(db, '00000000-0000-4000-8000-000000000000')).toBeNull()
  })

  it('tells the year which claims rest on a document that may be kept twice, so Home and Year can warn before one is confirmed', async () => {
    const { pdf, photo, other } = await copies()
    const [first, second, alone, bare] = [await suggest([pdf]), await suggest([photo]), await suggest([other]), await suggest([])]
    const twice = async () => Object.fromEntries((await yearView(db, person, 2026, '2026-12-25')).claims.map(c => [c.id, c.keptTwice]))
    expect(await twice()).toEqual({ [first.id]: pdf, [second.id]: photo, [alone.id]: null, [bare.id]: null })
    // Said to be different, or with one copy in the bin, there is nothing left to warn about.
    await markDistinct(db, pdf, photo)
    expect(await twice()).toEqual({ [first.id]: null, [second.id]: null, [alone.id]: null, [bare.id]: null })
    await forgetDistinct(db, pdf, photo)
    await binDocument(db, photo)
    expect((await twice())[first.id]).toBeNull()
  })

  it('refuses to confirm a suggested claim while its document may be kept twice, and says what to do', async () => {
    const { pdf, photo, other } = await copies()
    const [first, second, alone] = [await suggest([pdf]), await suggest([photo]), await suggest([other])]
    const statusOf = async (id: string) => (await db.select().from(claims).where(eq(claims.id, id)))[0]?.status
    const refusal = { statusCode: 409, statusMessage: 'Its document may be kept twice. Open the document in Records and say which copy to keep, then confirm.' }
    // Either copy: confirming both would count one bill twice.
    await expect(confirmClaim(db, first.id)).rejects.toMatchObject(refusal)
    await expect(confirmClaim(db, second.id)).rejects.toMatchObject(refusal)
    expect([await statusOf(first.id), await statusOf(second.id)]).toEqual(['suggested', 'suggested'])
    // A claim on a document nothing looks like is confirmed as before, and confirming it again changes nothing.
    await confirmClaim(db, alone.id)
    await confirmClaim(db, alone.id)
    expect(await statusOf(alone.id)).toBe('confirmed')
    // Once the person has said the two are different, both can be confirmed.
    await markDistinct(db, pdf, photo)
    await confirmClaim(db, first.id)
    expect(await statusOf(first.id)).toBe('confirmed')
    // Or once one copy is in the bin.
    await forgetDistinct(db, pdf, photo)
    await expect(confirmClaim(db, second.id)).rejects.toMatchObject(refusal)
    await binDocument(db, pdf)
    await confirmClaim(db, second.id)
    expect(await statusOf(second.id)).toBe('confirmed')
    await expect(confirmClaim(db, '00000000-0000-4000-8000-000000000000')).rejects.toMatchObject({ statusCode: 404 })
  })

  it('still lets a person add a claim by hand on a document that may be kept twice: only confirming a suggestion is held back', async () => {
    const { pdf } = await copies()
    const byHand = await suggest([pdf], 'confirmed')
    expect((await db.select().from(claims).where(eq(claims.id, byHand.id)))[0]?.status).toBe('confirmed')
  })

  it('holds back a suggested claim whose document is filed under another year than the claim, and the year says so too', async () => {
    const [pdf, photo] = [(await save('last year, from the email', 2025)).id, (await save('last year, photo', 2025)).id]
    for (const id of [pdf, photo]) await updateDocument(db, vault, id, { kind: 'receipt', vendor: 'Telco Mobile Sdn Bhd', documentDate: '2025-12-30', totalSen: RM(25) })
    const late = await suggest([pdf])
    expect((await yearView(db, person, 2026, '2026-12-25')).claims.find(c => c.id === late.id)?.keptTwice).toBe(pdf)
    await expect(confirmClaim(db, late.id)).rejects.toMatchObject({ statusCode: 409 })
  })

  it('pairs two payslips for the same month by the employer read from them', async () => {
    const [first, second] = [(await save('march payslip')).id, (await save('march payslip again')).id]
    for (const id of [first, second]) await updateDocument(db, vault, id, { kind: 'income' })
    const figures = { form: 'payslip' as const, period: '2026-03', year: 2026, grossSen: RM(7000), pcbSen: null, epfSen: null, socsoSen: null }
    await db.insert(documentPay).values([{ documentId: first, employer: 'Contoso Sdn Bhd', ...figures }, { documentId: second, employer: 'CONTOSO SDN. BHD.', ...figures }])
    expect(await pairs()).toEqual({ [first]: [second], [second]: [first] })
  })

  it('remembers that two are different, once however it is said, and can forget it', async () => {
    const { pdf, photo, other } = await copies()
    await markDistinct(db, pdf, photo)
    await markDistinct(db, photo, pdf)
    expect(await db.select().from(documentDistinct)).toHaveLength(1)
    expect(await pairs()).toEqual({ [pdf]: [], [photo]: [], [other]: [] })
    await forgetDistinct(db, photo, pdf)
    expect(await db.select().from(documentDistinct)).toEqual([])
    expect(await pairs()).toEqual({ [pdf]: [photo], [photo]: [pdf], [other]: [] })
    // Forgotten with either document when it is deleted for good.
    await markDistinct(db, pdf, photo)
    await binDocument(db, photo)
    await purgeDocuments(db, vault, new Date(Date.now() + 31 * DAY))
    expect(await db.select().from(documentDistinct)).toEqual([])
    await expect(markDistinct(db, pdf, pdf)).rejects.toThrow()
    await expect(markDistinct(db, pdf, photo)).rejects.toThrow(/no longer exists/)
  })

  it('never calls a copy in the bin a duplicate', async () => {
    const { pdf, photo, other } = await copies()
    await binDocument(db, photo)
    expect(await pairs()).toEqual({ [pdf]: [], [other]: [] })
    expect(await pairs(true)).toEqual({ [photo]: [] })
    await binDocument(db, pdf)
    expect(await pairs(true)).toEqual({ [pdf]: [], [photo]: [] })
  })

  it('keeps one: the other goes to the bin with only its own suggested claims', async () => {
    const { pdf, photo, other } = await copies()
    const kept = await suggest([pdf], 'confirmed')
    const own = await suggest([photo])
    const shared = await suggest([photo, pdf], 'suggested', RM(5))
    const elsewhere = await suggest([other])
    const removed = await binDuplicate(db, photo, pdf)
    expect(removed.claims.map(c => c.id)).toEqual([own.id])
    expect((await db.select().from(claims)).map(c => c.id).sort()).toEqual([kept.id, shared.id, elsewhere.id].sort())
    expect((await db.select().from(documents).where(eq(documents.id, photo)))[0]?.binnedAt).not.toBeNull()
    expect(await pairs()).toEqual({ [pdf]: [], [other]: [] })
    // Pressed twice, or in two windows: nothing more happens.
    expect(await binDuplicate(db, photo, pdf)).toEqual({ claims: [], binned: [] })
  })

  it('undoes it without losing anything', async () => {
    const { pdf, photo } = await copies()
    await suggest([pdf], 'confirmed')
    await suggest([photo])
    await suggest([photo], 'suggested', RM(7))
    await suggest([photo, pdf], 'suggested', RM(5))
    await db.update(claims).set({ note: 'March bill' })
    const before = await state()
    const removed = sent(await binDuplicate(db, photo, pdf))
    expect(removed.claims).toHaveLength(2)
    expect(await state()).not.toEqual(before)
    await restoreDuplicate(db, photo, removed.claims)
    expect(await state()).toEqual(before)
    expect(await pairs()).toMatchObject({ [pdf]: [photo], [photo]: [pdf] })
    // Undo pressed twice puts nothing back twice.
    await restoreDuplicate(db, photo, removed.claims)
    expect(await state()).toEqual(before)
  })

  it('undoes it for a relief switched off since, which still takes no new claim', async () => {
    const { pdf, photo } = await copies()
    await suggest([photo])
    await saveChange(db, 2026, { action: 'off', target: 'LIFESTYLE' })
    const before = await state()
    const removed = sent(await binDuplicate(db, photo, pdf))
    expect(removed.claims).toHaveLength(1)
    expect((await state()).claims).toEqual([])
    await restoreDuplicate(db, removed.binned, removed.claims)
    expect(await state()).toEqual(before)
    await expect(suggest([pdf])).rejects.toMatchObject({ statusCode: 422 })
    expect(await state()).toEqual(before)
    // Only the switch is passed over: what else a claim must pass still holds.
    const again = sent(await binDuplicate(db, photo, pdf))
    await expect(restoreDuplicate(db, again.binned, again.claims.map(c => ({ ...c, amountSen: 0 })))).rejects.toMatchObject({ statusCode: 422 })
    await expect(restoreDuplicate(db, again.binned, again.claims.map(c => ({ ...c, code: 'NO_SUCH' })))).rejects.toMatchObject({ statusCode: 422 })
    await restoreDuplicate(db, again.binned, again.claims)
    expect(await state()).toEqual(before)
  })

  it('undoing "different" leaves everything as it was', async () => {
    const { pdf, photo } = await copies()
    const before = await state()
    await markDistinct(db, photo, pdf)
    await forgetDistinct(db, photo, pdf)
    expect(await state()).toEqual(before)
  })

  it('never bins a copy with a confirmed claim, a copy of nothing, or someone else’s copy', async () => {
    const { pdf, photo } = await copies()
    await suggest([pdf], 'confirmed')
    await suggest([pdf])
    const before = await state()
    await expect(binDuplicate(db, pdf, photo)).rejects.toThrow(/confirmed/)
    await expect(binDuplicate(db, pdf, pdf)).rejects.toThrow()
    // The other copy went to the bin in another window: binning this one too would leave none.
    await binDocument(db, pdf)
    await expect(binDuplicate(db, photo, pdf)).rejects.toThrow(/bin/)
    await restoreDocument(db, pdf)
    const spouse = (await addTaxpayer(db, { name: 'Badrul', birthDate: '1988-01-01', gender: 'male' })).id
    const theirs = (await saveDocument(db, vault, { personId: spouse, year: 2026, fileName: 'theirs.png', bytes: png('theirs') })).id
    await expect(binDuplicate(db, theirs, pdf)).rejects.toThrow(/someone else/)
    await expect(markDistinct(db, theirs, pdf)).rejects.toThrow(/someone else/)
    expect(await state()).toMatchObject({ claims: before.claims, links: before.links, distinct: [] })
    // A suggestion put back for another person's document is refused.
    const settled = await state()
    const removed = sent(await binDuplicate(db, photo, pdf))
    await expect(restoreDuplicate(db, theirs, [{ ...before.claims[0]!, id: crypto.randomUUID(), status: 'suggested', createdAt: new Date().toISOString() }])).rejects.toThrow()
    await restoreDuplicate(db, photo, removed.claims)
    expect(await state()).toEqual(settled)
  })
  it('undo never links a copy to a claim that was already there: someone else’s, or the person’s own confirmed one', async () => {
    const { pdf, photo } = await copies()
    const mine = await suggest([pdf], 'confirmed')
    await suggest([photo])
    const spouse = (await addTaxpayer(db, { name: 'Badrul', birthDate: '1988-01-01', gender: 'male' })).id
    const theirDoc = (await saveDocument(db, vault, { personId: spouse, year: 2026, fileName: 'theirs.png', bytes: png('theirs') })).id
    const theirs = await addClaim(db, { personId: spouse, year: 2026, code: 'LIFESTYLE', amountSen: RM(40), claimant: 'self', status: 'suggested', documentIds: [theirDoc] })
    const before = await state()
    const removed = sent(await binDuplicate(db, photo, pdf))
    // The page hands back two more: the spouse's claim under this person's name, and this person's confirmed claim as a suggestion.
    const forged = [theirs.id, mine.id].map(id => ({ ...removed.claims[0]!, id, amountSen: RM(1), note: 'forged' }))
    await restoreDuplicate(db, photo, [...removed.claims, ...forged])
    expect(await state()).toEqual(before)
  })

  it('undo checks a claim it puts back as it would a new one, and puts back nothing when one fails', async () => {
    const { pdf, photo } = await copies()
    await suggest([photo])
    await suggest([photo], 'suggested', RM(7))
    const before = await state()
    const removed = sent(await binDuplicate(db, photo, pdf))
    const [good, second] = removed.claims as [typeof removed.claims[number], typeof removed.claims[number]]
    const binned = await state()
    const refused = async (change: Partial<typeof second>, statusCode: number) => {
      await expect(restoreDuplicate(db, photo, [good, { ...second, ...change }])).rejects.toMatchObject({ statusCode })
      expect(await state()).toEqual(binned)
    }
    await refused({ code: 'MADE_UP_RELIEF' }, 422)
    await refused({ childId: crypto.randomUUID() }, 404)
    await refused({ amountSen: 0 }, 422)
    await refused({ amountSen: -5 }, 422)
    await refused({ year: 1999 }, 404)
    const spouse = (await addTaxpayer(db, { name: 'Badrul', birthDate: '1988-01-01', gender: 'male' })).id
    await refused({ personId: spouse }, 422)
    expect((await db.select().from(claims)).map(c => c.personId)).toEqual([])
    // A status the page typed is not taken: what comes back is a suggestion, under the document's owner.
    const typed: typeof removed.claims = JSON.parse(JSON.stringify(removed.claims).replaceAll('"suggested"', '"confirmed"'))
    await restoreDuplicate(db, photo, typed)
    expect(await state()).toEqual(before)
  })

  /** One bill kept four times: the same email forwarded, a photo and a download. */
  async function four(): Promise<string[]> {
    const ids: string[] = []
    for (const seed of ['first forward', 'second forward', 'photo', 'download']) {
      const { id } = await save(seed)
      await updateDocument(db, vault, id, { kind: 'receipt', ...bill })
      ids.push(id)
    }
    return ids
  }
  const binnedIds = async () => (await db.select().from(documents)).filter(d => d.binnedAt).map(d => d.id).sort()

  it('keeps one of several in one step: every other copy goes to the bin with only the suggestions that rest on them alone', async () => {
    const [kept, ...rest] = await four() as [string, string, string, string]
    const [b, c, d] = rest as [string, string, string]
    const stays = await suggest([kept, b])
    const own = await suggest([b], 'suggested', RM(7))
    // Suggested for two copies that both go: it goes, and comes back on both.
    const both = await suggest([c, d], 'suggested', RM(5))
    await db.update(claims).set({ note: 'March bill' })
    const before = await state()
    const removed = sent(await binDuplicate(db, rest, kept))
    expect(removed.binned.sort()).toEqual([...rest].sort())
    expect(removed.claims.map(x => x.id).sort()).toEqual([own.id, both.id].sort())
    expect(removed.claims.find(x => x.id === both.id)?.documentIds?.sort()).toEqual([c, d].sort())
    expect(await binnedIds()).toEqual([...rest].sort())
    expect((await db.select().from(claims)).map(x => x.id)).toEqual([stays.id])
    expect(await pairs()).toEqual({ [kept]: [] })
    // One Undo puts all of it back, and pressed twice puts nothing back twice.
    await restoreDuplicate(db, removed.binned, removed.claims)
    expect(await state()).toEqual(before)
    await restoreDuplicate(db, removed.binned, removed.claims)
    expect(await state()).toEqual(before)
    expect((await pairs())[kept]?.sort()).toEqual([...rest].sort())
  })

  it('undoes only what the press binned: a copy already in the bin stays there', async () => {
    const [kept, b, c] = await four() as [string, string, string, string]
    await binDocument(db, b)
    const before = await state()
    const removed = sent(await binDuplicate(db, [b, c], kept))
    expect(removed.binned).toEqual([c])
    await restoreDuplicate(db, removed.binned, removed.claims)
    expect(await state()).toEqual(before)
  })

  it('bins none of several when one of them has a confirmed claim, is the kept one, or is someone else’s', async () => {
    const [kept, b, c, d] = await four() as [string, string, string, string]
    await suggest([c], 'confirmed')
    await suggest([b])
    const spouse = (await addTaxpayer(db, { name: 'Badrul', birthDate: '1988-01-01', gender: 'male' })).id
    const theirs = (await saveDocument(db, vault, { personId: spouse, year: 2026, fileName: 'theirs.png', bytes: png('theirs') })).id
    const before = await state()
    await expect(binDuplicate(db, [b, c, d], kept)).rejects.toThrow(/confirmed/)
    await expect(binDuplicate(db, [b, kept], kept)).rejects.toThrow()
    await expect(binDuplicate(db, [b, theirs], kept)).rejects.toThrow(/someone else/)
    expect(await state()).toEqual(before)
    // Keeping the claimed one: the unclaimed ones go, the open one among them.
    const removed = sent(await binDuplicate(db, [kept, b, d], c))
    expect(removed.binned.sort()).toEqual([kept, b, d].sort())
    expect(removed.claims).toHaveLength(1)
    // A suggestion handed back for a copy that was not part of the press is refused.
    await expect(restoreDuplicate(db, [b], [{ ...removed.claims[0]!, documentIds: [theirs] }])).rejects.toThrow()
    await restoreDuplicate(db, removed.binned, removed.claims)
    expect(await state()).toEqual(before)
  })

  it('calls one document different from several in one step, and undoing forgets only the pairs that step made', async () => {
    const [open, b, c, d] = await four() as [string, string, string, string]
    await markDistinct(db, open, d)
    const before = await state()
    const created = await setDistinct(db, [b, c, d].map(other => pairOf(open, other)), true)
    expect(created).toHaveLength(2)
    expect((await pairs())[open]).toEqual([])
    expect((await pairs())[b]?.sort()).toEqual([c, d].sort())
    await setDistinct(db, created, false)
    expect(await state()).toEqual(before)
  })

  /** One bill kept three times with dates that drift: the first is like the second and the second like the third, the first and third are six days apart. */
  async function chain(): Promise<[string, string, string]> {
    const ids: string[] = []
    for (const [seed, documentDate] of [['issued', '2026-03-01'], ['paid', '2026-03-04'], ['photo', '2026-03-07']] as const) {
      const { id } = await save(seed)
      await updateDocument(db, vault, id, { kind: 'receipt', ...bill, documentDate })
      ids.push(id)
    }
    const [a, b, c] = ids
    if (!a || !b || !c) throw new Error('three were saved')
    return [a, b, c]
  }
  const sorted = (found: Record<string, string[]>) => Object.fromEntries(Object.entries(found).map(([id, others]) => [id, [...others].sort()]))

  it('names every copy of a chain on each of them, also the two that were never matched with each other', async () => {
    const [a, b, c] = await chain()
    expect(sorted(await pairs())).toEqual({ [a]: [b, c].sort(), [b]: [a, c].sort(), [c]: [a, b].sort() })
    expect((await findDocument(db, c))?.item.duplicateOf.sort()).toEqual([a, b].sort())
  })

  it('settles a chain in one press: exactly one is kept, and the bill cannot be confirmed twice', async () => {
    const [a, b, c] = await chain()
    const [onA, onB, onC] = [await suggest([a]), await suggest([b]), await suggest([c])]
    for (const claim of [onA, onB, onC]) await expect(confirmClaim(db, claim.id)).rejects.toThrow(/kept twice/)
    // What the notice on the last copy sends: every copy it names.
    const others = (await findDocument(db, c))?.item.duplicateOf ?? []
    const removed = await binDuplicate(db, others, c)
    expect(removed.binned.sort()).toEqual([a, b].sort())
    expect(await binnedIds()).toEqual([a, b].sort())
    expect(await pairs()).toEqual({ [c]: [] })
    expect((await db.select().from(claims)).map(x => x.id)).toEqual([onC.id])
    await confirmClaim(db, onC.id)
    expect((await claimsIn(db, person, 2026)).filter(x => x.status === 'confirmed').map(x => x.id)).toEqual([onC.id])
  })

  it('calls one of a chain different from every copy: the others are still copies of each other when they look alike', async () => {
    const [a, b, c] = await chain()
    const ofC = (await findDocument(db, c))?.item.duplicateOf ?? []
    const created = await setDistinct(db, ofC.map(other => pairOf(c, other)), true)
    expect(created).toHaveLength(2)
    expect(await pairs()).toEqual({ [a]: [b], [b]: [a], [c]: [] })
    await setDistinct(db, created, false)
    // The one in the middle held the chain together: without it the first and the third were never alike.
    const ofB = (await findDocument(db, b))?.item.duplicateOf ?? []
    await setDistinct(db, ofB.map(other => pairOf(b, other)), true)
    expect(await pairs()).toEqual({ [a]: [], [b]: [], [c]: [] })
  })

  it('never lists, and never bins, a document the person said is different, though a third copy looks like both', async () => {
    const [a, c, b, d] = await four() as [string, string, string, string]
    await markDistinct(db, a, c)
    // b and d look like both of them.
    expect(sorted(await pairs())).toEqual({ [a]: [b, d].sort(), [c]: [b, d].sort(), [b]: [a, c, d].sort(), [d]: [a, b, c].sort() })
    expect((await findDocument(db, a))?.item.duplicateOf).not.toContain(c)
    const before = await state()
    const stale = { statusCode: 409, statusMessage: expect.stringMatching(/no longer copies of each other/) }
    await expect(binDuplicate(db, c, a)).rejects.toMatchObject(stale)
    await expect(binDuplicate(db, [b, c], a)).rejects.toMatchObject(stale)
    expect(await state()).toEqual(before)
    // Only what was chosen goes, and Undo brings back exactly that.
    const removed = sent(await binDuplicate(db, [b], a))
    expect(removed.binned).toEqual([b])
    expect(await binnedIds()).toEqual([b])
    await restoreDuplicate(db, removed.binned, removed.claims)
    expect(await state()).toEqual(before)
  })

  it('moves only the copies named, leaves the rest listed, and Undo brings back exactly those', async () => {
    const [kept, b, c, d] = await four() as [string, string, string, string]
    const before = await state()
    const removed = sent(await binDuplicate(db, [c], kept))
    expect(removed.binned).toEqual([c])
    expect(await binnedIds()).toEqual([c])
    expect((await pairs())[kept]?.sort()).toEqual([b, d].sort())
    await restoreDuplicate(db, removed.binned, removed.claims)
    expect(await state()).toEqual(before)
  })

  it('keeps a bill paid every day apart: each lists only what is within seven days, nothing is ticked, and a far one cannot be binned', async () => {
    const ids: string[] = []
    for (let n = 1; n <= 30; n++) {
      const { id } = await save(`parking ${n}`)
      // Photos that name nobody. With the operator named, four or more dates in a week are a regular bill, and none is marked.
      await updateDocument(db, vault, id, { kind: 'receipt', totalSen: RM(5), documentDate: `2026-04-${String(n).padStart(2, '0')}` })
      ids.push(id)
    }
    const listed = await listDocuments(db, vault, { personId: person, year: 2026 })
    const byId = new Map(listed.map(d => [d.id, d]))
    for (const [at, id] of ids.entries()) {
      const near = ids.filter((_, n) => n !== at && Math.abs(n - at) <= 7)
      const item = byId.get(id)!
      expect([...item.duplicateOf].sort()).toEqual([...near].sort())
      expect(item.duplicateOf.length).toBeLessThanOrEqual(14)
      // What the notice ticks before anyone chooses: nothing, because every date differs.
      expect(copyPicks(item, item.duplicateOf.flatMap(other => byId.get(other) ?? [])).filter(p => p.ticked)).toEqual([])
    }
    const [first, second, ninth, last] = [ids[0]!, ids[1]!, ids[8]!, ids[29]!]
    for (const far of [ninth, last]) await expect(binDuplicate(db, far, first)).rejects.toMatchObject({ statusCode: 409 })
    await expect(binDuplicate(db, [second, ninth], first)).rejects.toMatchObject({ statusCode: 409 })
    expect(await binnedIds()).toEqual([])
    // One the person ticked themselves does go.
    expect((await binDuplicate(db, second, first)).binned).toEqual([second])
  })

  it('marks no receipt of a regular bill, the same amount from the same issuer day after day, so each can be claimed', async () => {
    const ids: string[] = []
    for (let n = 1; n <= 12; n++) {
      const { id } = await save(`parking ${n}`)
      await updateDocument(db, vault, id, { kind: 'receipt', vendor: 'Parking Operator Sdn Bhd', totalSen: RM(5), documentDate: `2026-04-${String(n).padStart(2, '0')}` })
      ids.push(id)
    }
    expect(await pairs()).toEqual(Object.fromEntries(ids.map(id => [id, []])))
    const [fifth, sixth] = [ids[4]!, ids[5]!]
    await confirmClaim(db, (await suggest([fifth], 'suggested', RM(5))).id)
    // The fifth kept twice: only those two are marked, and each names only the other.
    const again = (await save('parking 5 again')).id
    await updateDocument(db, vault, again, { kind: 'receipt', vendor: 'Parking Operator Sdn Bhd', totalSen: RM(5), documentDate: '2026-04-05' })
    expect(await pairs()).toEqual({ ...Object.fromEntries(ids.map(id => [id, []])), [fifth]: [again], [again]: [fifth] })
    await expect(confirmClaim(db, (await suggest([again], 'suggested', RM(5))).id)).rejects.toThrow(/kept twice/)
    await expect(binDuplicate(db, sixth, fifth)).rejects.toMatchObject({ statusCode: 409 })
  })

  it('never ties two issuers through a copy that names nobody', async () => {
    const [x, bare, y] = [(await save('telco')).id, (await save('nobody named')).id, (await save('clinic')).id]
    await updateDocument(db, vault, x, { kind: 'receipt', ...bill })
    await updateDocument(db, vault, bare, { kind: 'receipt', documentDate: bill.documentDate, totalSen: bill.totalSen })
    await updateDocument(db, vault, y, { kind: 'receipt', ...bill, vendor: 'Klinik Seri' })
    expect(sorted(await pairs())).toEqual({ [x]: [bare], [bare]: [x, y].sort(), [y]: [bare] })
    await expect(binDuplicate(db, y, x)).rejects.toMatchObject({ statusCode: 409 })
    await expect(binDuplicate(db, [bare, y], x)).rejects.toMatchObject({ statusCode: 409 })
    expect(await binnedIds()).toEqual([])
  })

  it('refuses more in one press than the notice lets anyone tick', async () => {
    const [kept, ...rest] = await four() as [string, string, string, string]
    const before = await state()
    const made = Array.from({ length: BIN_AT_ONCE + 1 - rest.length }, () => randomUUID())
    await expect(binDuplicate(db, [...rest, ...made], kept)).rejects.toMatchObject({ statusCode: 422, statusMessage: expect.stringMatching(/At most 20/) })
    expect(await state()).toEqual(before)
  })

  it('bins nothing that is no longer a copy of the kept one: a window left open, or a list made up', async () => {
    const { pdf, photo, other } = await copies()
    const [a, b, c] = await chain()
    const before = await state()
    const stale = /no longer copies of each other\. Reopen the document\./
    // A list made up: another bill, and one unrelated bill among real copies.
    await expect(binDuplicate(db, other, pdf)).rejects.toMatchObject({ statusCode: 409, statusMessage: expect.stringMatching(stale) })
    await expect(binDuplicate(db, [photo, a], pdf)).rejects.toThrow(stale)
    await expect(binDuplicate(db, [a, b, other], c)).rejects.toThrow(stale)
    expect(await state()).toEqual(before)
    // In another window the person said the open one is different.
    const created = await setDistinct(db, [a, b].map(x => pairOf(c, x)), true)
    await expect(binDuplicate(db, [a, b], c)).rejects.toThrow(stale)
    expect(await binnedIds()).toEqual([])
    await setDistinct(db, created, false)
    // Or corrected its total.
    await updateDocument(db, vault, c, { totalSen: RM(26) })
    await expect(binDuplicate(db, [a, b], c)).rejects.toThrow(stale)
    expect(await binnedIds()).toEqual([])
    // What is still a copy is settled as before.
    expect((await binDuplicate(db, a, b)).binned).toEqual([a])
  })
})

describe('whose document it is', () => {
  it('says where a copy is already filed', async () => {
    const { id } = await save('a', 2025)
    const other = (await addTaxpayer(db, { name: 'Ben', birthDate: null, gender: null })).id
    expect(await saveDocument(db, vault, { personId: other, year: 2026, fileName: 'x.png', bytes: png('a') }))
      .toEqual({ id, duplicate: true, personId: person, year: 2025, fromBin: false })
  })

  it('belongs to a taxpayer, and proves only that person’s claims', async () => {
    const { id } = await save('a')
    const other = (await addTaxpayer(db, { name: 'Ben', birthDate: null, gender: null })).id
    const child = await addChild(db, { name: 'Mia', birthDate: '2020-01-01', claimedBy: person })
    await expect(saveDetails(db, vault, id, { personId: child.id })).rejects.toThrow()
    const claim = { year: 2026, code: 'LIFESTYLE', amountSen: RM(10), claimant: 'self', status: 'confirmed' } as const
    await expect(addClaim(db, { ...claim, personId: other, documentIds: [id] })).rejects.toThrow()
    await expect(addClaim(db, { ...claim, personId: child.id })).rejects.toThrow()
    await expect(addClaim(db, { ...claim, personId: person, childId: other })).rejects.toThrow()
    const theirs = await addClaim(db, { ...claim, personId: other })
    await expect(linkToClaim(db, id, theirs.id)).rejects.toThrow()
    expect((await listDocuments(db, vault, { personId: person }))[0]?.claims).toEqual([])
  })

  it('leaves its claims behind when it moves to someone else', async () => {
    const { id } = await save('a')
    const other = (await addTaxpayer(db, { name: 'Ben', birthDate: null, gender: null })).id
    const claim = { personId: person, year: 2026, code: 'LIFESTYLE', amountSen: RM(10), claimant: 'self', documentIds: [id] } as const
    await addClaim(db, { ...claim, status: 'confirmed', documentIds: [id] })
    await addClaim(db, { ...claim, status: 'suggested', documentIds: [id] })
    await saveDetails(db, vault, id, { personId: other })
    expect((await listDocuments(db, vault, { personId: other }))[0]).toMatchObject({ id, claims: [] })
    expect(await claimsIn(db, person, 2026)).toMatchObject([{ status: 'confirmed', documentIds: [] }])
  })

  it('is no proof while it is in the bin', async () => {
    const { id } = await save('a')
    await addClaim(db, { personId: person, year: 2026, code: 'LIFESTYLE', amountSen: RM(10), claimant: 'self', status: 'confirmed', documentIds: [id] })
    expect((await claimsIn(db, person, 2026))[0]?.documentIds).toEqual([id])
    await binDocument(db, id)
    expect((await claimsIn(db, person, 2026))[0]?.documentIds).toEqual([])
    await restoreDocument(db, id)
    expect((await claimsIn(db, person, 2026))[0]?.documentIds).toEqual([id])
  })

  it('shows the day it arrived in Malaysia', async () => {
    await save('a')
    await db.update(documents).set({ receivedAt: new Date('2026-03-01T17:30:00Z') })
    expect((await listDocuments(db, vault, { personId: person }))[0]?.receivedOn).toBe('2026-03-02')
  })
})

describe('checking', () => {
  it('reports damaged and missing files, and leaves unknown files alone', async () => {
    const a = await save('a')
    const b = await save('b')
    await save('c')
    const path = join(vault.dir, sha(png('a')))
    const bytes = await readFile(path)
    bytes[bytes.length - 1] = (bytes.at(-1) ?? 0) ^ 1
    await writeFile(path, bytes)
    await rm(join(vault.dir, sha(png('b'))))
    await writeFile(join(vault.dir, 'f'.repeat(64)), 'unknown')
    expect(await checkDocuments(db, vault)).toEqual({ checked: 3, damaged: 2, unknown: 1 })
    expect((await listDocuments(db, vault, { personId: person })).filter(d => d.damaged).map(d => d.id).sort()).toEqual([a.id, b.id].sort())
    expect(await readdir(vault.dir)).toContain('f'.repeat(64))
  })

  it('repairs a damaged document when the same file is added again', async () => {
    const { id } = await save('a')
    await rm(join(vault.dir, sha(png('a'))))
    await checkDocuments(db, vault)
    expect(await save('a')).toMatchObject({ id, duplicate: true })
    expect(await checkDocuments(db, vault)).toMatchObject({ damaged: 0 })
    expect((await openDocument(db, vault, id)).bytes.equals(png('a'))).toBe(true)
  })

  it('repairs damage the nightly check has not seen yet', async () => {
    const { id } = await save('a')
    await writeFile(join(vault.dir, sha(png('a'))), 'scrambled')
    await save('a')
    expect((await openDocument(db, vault, id)).bytes.equals(png('a'))).toBe(true)
  })

  it('says what to do about a damaged file', async () => {
    const { id } = await save('a')
    await rm(join(vault.dir, sha(png('a'))))
    await expect(openDocument(db, vault, id)).rejects.toMatchObject({ statusCode: 409, statusMessage: expect.stringContaining('Add the same file again') })
  })

  it('deletes no file while a backup is copying', async () => {
    await save('gone')
    await db.delete(documents)
    await db.insert(deletionLog).values({ sha256: sha(png('gone')) })
    await writeFile(vault.backupRunningFile, '')
    await checkDocuments(db, vault)
    expect(await readdir(vault.dir)).toHaveLength(1)
    await rm(vault.backupRunningFile)
    await checkDocuments(db, vault)
    expect(await readdir(vault.dir)).toEqual([])
  })

  it('removes a file whose document was purged before the file could be deleted', async () => {
    await save('gone')
    await db.delete(documents)
    await db.insert(deletionLog).values({ sha256: sha(png('gone')) })
    await checkDocuments(db, vault)
    expect(await readdir(vault.dir)).toEqual([])
  })
})

describe('how long documents are kept', () => {
  it('has no date until the year is filed, then seven years after the filing year', async () => {
    await save('a')
    expect(await retentionOf(db, person)).toEqual([expect.objectContaining({ year: 2026, count: 1, filedOn: null, keepUntil: null })])
    await filed(2026, '2027-04-20')
    expect((await retentionOf(db, person))[0]?.keepUntil).toBe('2034-12-31')
  })

  it('counts from the later year when filed late or corrected', async () => {
    await save('a', 2025)
    await filed(2025, '2026-04-20')
    await filed(2025, '2028-02-01')
    expect((await retentionOf(db, person))[0]?.keepUntil).toBe('2035-12-31')
  })

  it('has no date while held, and gets it back afterwards', async () => {
    await save('a')
    await filed(2026, '2027-04-20')
    const hold = await addHold(db, { personId: person, year: 2026, reason: 'audit', note: null })
    expect((await retentionOf(db, person))[0]).toMatchObject({ keepUntil: null, holds: [{ id: hold.id, reason: 'audit' }] })
    await releaseHold(db, hold.id)
    expect((await retentionOf(db, person))[0]?.keepUntil).toBe('2034-12-31')
  })

  it('asks once a year, and only bins after a yes', async () => {
    await save('old')
    await filed(2026, '2027-04-20')
    expect(await reviewDue(db, '2034-12-31')).toBeNull()
    expect(await reviewDue(db, '2035-01-01')).toEqual({ count: 1, groups: [{ personId: person, name: 'Aina', year: 2026, count: 1 }] })
    await answerReview(db, 'keep', '2035-01-01')
    expect(await reviewDue(db, '2035-06-01')).toBeNull()
    expect(await listDocuments(db, vault, { personId: person })).toHaveLength(1)
    expect(await reviewDue(db, '2036-01-01')).not.toBeNull()
    await answerReview(db, 'binned', '2036-01-01')
    expect(await listDocuments(db, vault, { personId: person })).toHaveLength(0)
    expect(await listDocuments(db, vault, { personId: person, binned: true })).toHaveLength(1)
  })
})

describe('the bin', () => {
  const later = (days: number): Date => new Date(Date.now() + days * DAY)

  it('deletes for good only after 30 days', async () => {
    const { id } = await save('a')
    await binDocument(db, id)
    expect(await purgeDocuments(db, vault, later(29))).toBe(0)
    expect(await purgeDocuments(db, vault, later(31))).toBe(1)
    expect(await readdir(vault.dir)).toEqual([])
    expect(await db.select().from(documents)).toEqual([])
    expect((await db.select().from(deletionLog)).map(d => d.sha256)).toEqual([sha(png('a'))])
  })

  it('never deletes held documents, or anything while a backup is copying', async () => {
    const { id } = await save('a')
    await binDocument(db, id)
    const hold = await addHold(db, { personId: person, year: 2026, reason: 'other', note: null })
    expect(await purgeDocuments(db, vault, later(31))).toBe(0)
    await releaseHold(db, hold.id)
    await writeFile(vault.backupRunningFile, '')
    await utimes(vault.backupRunningFile, later(31), later(31))
    expect(await purgeDocuments(db, vault, later(31))).toBe(0)
    expect(await purgeDocuments(db, vault, later(32))).toBe(1)
  })

  it('comes back by choice, or when the same file is added again', async () => {
    const { id } = await save('a')
    await binDocument(db, id)
    await restoreDocument(db, id)
    expect(await listDocuments(db, vault, { personId: person })).toHaveLength(1)
    await binDocument(db, id)
    await save('a')
    expect(await purgeDocuments(db, vault, later(31))).toBe(0)
    await binDocument(db, id)
    await purgeDocuments(db, vault, later(31))
    await save('a')
    expect(await db.select().from(deletionLog)).toEqual([])
    expect(await checkDocuments(db, vault)).toEqual({ checked: 1, damaged: 0, unknown: 0 })
  })
})

describe('export', () => {
  it('holds every original unchanged, with an index a spreadsheet cannot run', async () => {
    const { id } = await save('a')
    await save('b')
    await save('other year', 2025)
    await updateDocument(db, vault, id, { vendor: '=HYPERLINK("http://x")', documentDate: '2026-03-01', totalSen: RM(120) })
    await addSource(db, { personId: person, kind: 'job', name: 'Employer', startDate: '2026-01-01', monthlySen: RM(5000) })
    await addClaim(db, { personId: person, year: 2026, code: 'LIFESTYLE', amountSen: RM(120), claimant: 'self', status: 'confirmed', documentIds: [id] })
    await addClaim(db, { personId: person, year: 2026, code: 'LIFESTYLE_SPORTS', amountSen: RM(77), claimant: null, status: 'confirmed' })
    const chunks: Uint8Array[] = []
    for await (const chunk of exportYear(db, vault, person, 2026, '2026-12-25')) chunks.push(chunk)
    const files = unzipSync(Buffer.concat(chunks))
    const names = Object.keys(files).sort()
    expect(names.filter(n => n.startsWith('originals/'))).toHaveLength(2)
    const sums = strFromU8(files['SHA256SUMS'] ?? new Uint8Array()).trim().split('\n').map(l => l.split('  '))
    expect(sums).toHaveLength(2)
    for (const [hash, name] of sums) expect(sha(files[name ?? ''] ?? new Uint8Array())).toBe(hash)
    const index = strFromU8(files['index.csv'] ?? new Uint8Array())
    expect(index).toContain(`"'=HYPERLINK(""http://x"")"`)
    expect(index).toContain('120.00')
    expect(index).toContain('Lifestyle')
    expect(strFromU8((files['summary.pdf'] ?? new Uint8Array()).slice(0, 5))).toBe('%PDF-')
    const summary = await pdfText(files['summary.pdf'] ?? new Uint8Array())
    expect(summary).toMatch(/Reliefs[\s\S]*Lifestyle[\s\S]*120\.00[\s\S]*Total reliefs/)
    expect(summary).toMatch(/Recorded but not counted\s*Sport[^\n]*77\.00/)
    expect(summary).not.toMatch(/not counted[\s\S]*Lifestyle/)
  })

  it('stops rather than leave out a damaged document quietly', async () => {
    await save('a')
    await rm(join(vault.dir, sha(png('a'))))
    await expect((async () => { for await (const _ of exportYear(db, vault, person, 2026, '2026-12-25')); })()).rejects.toThrow(/damaged/)
  })
})
