import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Canvas, PDFDocument, loadImage } from '@napi-rs/canvas'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '../db/client'
import { claims, documentPay, documents, incomeSources } from '../db/schema'
import { photoForReader, shrink, toJpeg } from '../server/lib/photo'
import { readFile as readDocumentFile } from '../server/lib/read-file'
import { pixelsIn } from '../server/lib/image-size'
import { invoiceUrlIn, receiptDetails } from '../server/lib/receipt-text'
import type { AskModel } from '../server/lib/ask-model'
import { linkToSource, saveDetails, saveDocument, type Vault } from '../server/services/documents'
import { addTaxpayer, savePersonYear } from '../server/services/people'
import { addClaim, updateClaim } from '../server/services/claims'
import { addDocument, readDocument, readWithProvider, unlockDocument } from '../server/services/reading'
import { saveChange } from '../server/services/rule-edits'
import { yearView } from '../server/services/year'
import { emptyTables, testDb } from './db'
import { lockedPdf } from './locked-pdf'
import { qrPng } from './qr'

const INVOICE = 'https://myinvois.hasil.gov.my/F9D425P6DS7D8IU/share/LIJAF97HJJKH8298KHADH0990990909909'
const TODAY = '2026-12-25'

async function pdf(lines: string[], qr?: string, side?: number): Promise<Buffer> {
  const doc = new PDFDocument()
  const page = doc.beginPage(side ?? 595, side ?? 842)
  page.font = '14px Helvetica'
  lines.forEach((line, i) => page.fillText(line, 40, 60 + i * 24))
  if (qr) page.drawImage(await loadImage(await qrPng(qr)), 40, 400, ...(side ? [side / 4, side / 4] as const : []))
  doc.endPage()
  return doc.close()
}

describe('text on a receipt', () => {
  const details = (text: string) => receiptDetails(text, TODAY)

  it('takes the final total, not a subtotal, a tax or the cash handed over', () => {
    const text = 'Subtotal RM 100.00\nSST 8% 8.00\nTotal RM 108.00\nCash 120.00\nChange 12.00'
    expect(details(text).totalSen).toBe(108_00)
    expect(details('Total items 3\nGrand Total: RM1,234.50\nTotal tax 91.44').totalSen).toBe(1234_50)
    expect(details('TOTAL\nRM 45.90').totalSen).toBe(45_90)
  })

  it('reads dates day first, as Malaysian receipts write them', () => {
    expect(details('Date: 03/04/2026 14:22').documentDate).toBe('2026-04-03')
    expect(details('Tarikh 5 Mac 2026').documentDate).toBe('2026-03-05')
    expect(details('12 Aug 2025').documentDate).toBe('2025-08-12')
    expect(details('Issued 2026-02-28').documentDate).toBe('2026-02-28')
  })

  it('guesses nothing rather than something impossible', () => {
    expect(details('Thank you, come again')).toEqual({ totalSen: null, documentDate: null })
    expect(details('31/02/2026').documentDate).toBeNull()
    expect(details('Expires 01/01/2031').documentDate).toBeNull()
    expect(details('Total USD 45.00').totalSen).toBeNull()
  })

  it('accepts only real MyInvois links', () => {
    expect(invoiceUrlIn([INVOICE])).toBe(INVOICE)
    expect(invoiceUrlIn(['https://myinvois.hasil.gov.my.evil.example/a/share/b'])).toBeNull()
    expect(invoiceUrlIn(['http://myinvois.hasil.gov.my/a/share/b', 'javascript:alert(1)', 'hello'])).toBeNull()
    expect(invoiceUrlIn(['https://user:pw@myinvois.hasil.gov.my/a/share/b'])).toBeNull()
  })
})

describe('files', () => {
  it('finds the QR code in a photo', async () => {
    expect((await readDocumentFile(await qrPng(INVOICE), 'image/png')).codes).toEqual([INVOICE])
  })

  it('reads an iPhone photo', async () => {
    const heic = await readFile(new URL('./fixtures/receipt.heic', import.meta.url))
    expect((await readDocumentFile(heic, 'image/heic')).codes).toEqual([INVOICE])
  })

  it('reads the text and QR code of a PDF', async () => {
    const read = await readDocumentFile(await pdf(['Klinik Pergigian Sentosa', 'Total RM 250.00'], INVOICE), 'application/pdf')
    expect(read.text).toContain('Klinik Pergigian Sentosa')
    expect(read.codes).toEqual([INVOICE])
  })
})

describe('very large files', () => {
  const pngOf = (width: number, height: number): Buffer => {
    const header = Buffer.alloc(33)
    Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0, 0, 0, 13]).copy(header)
    header.write('IHDR', 12)
    header.writeUInt32BE(width, 16)
    header.writeUInt32BE(height, 20)
    return header
  }
  it('knows the size of a photo without opening it', async () => {
    expect(pixelsIn(pngOf(12_000, 12_000), 'image/png')).toBe(144_000_000)
    const jpeg = await new Canvas(640, 480).encode('jpeg')
    expect(pixelsIn(jpeg, 'image/jpeg')).toBe(640 * 480)
    const heic = await readFile(new URL('./fixtures/receipt.heic', import.meta.url))
    expect(pixelsIn(heic, 'image/heic')).toBeGreaterThan(10_000)
    expect(pixelsIn(Buffer.from('nothing'), 'image/jpeg')).toBeNull()
  })
  it('leaves an enormous photo unopened', async () => {
    await expect(readDocumentFile(pngOf(12_000, 12_000), 'image/png')).rejects.toThrow('too large')
  })
  it('reads the text and code of a poster-sized page', async () => {
    const read = await readDocumentFile(await pdf(['Klinik Pergigian Sentosa'], INVOICE, 6000), 'application/pdf')
    expect(read.text).toContain('Klinik Pergigian Sentosa')
    expect(read.codes).toEqual([INVOICE])
  })
})

describe('photos', () => {
  const grey = (...values: number[]) => new Uint8ClampedArray(values.flatMap(v => [v, v, v, 255]))

  it('averages a photo down in its own memory', () => {
    const data = grey(0, 10, 100, 110, 9, 20, 30, 120, 130, 9)
    const small = shrink({ width: 5, height: 2, data }, 9)
    expect([small.width, small.height]).toEqual([2, 1])
    expect([...small.data]).toEqual([...grey(15, 115)])
    expect(small.data.buffer).toBe(data.buffer)
    const same = { width: 5, height: 2, data }
    expect(shrink(same, 10)).toBe(same)
  })

  it('shows an iPhone photo as a JPEG of the same shape', async () => {
    const heic = await readFile(new URL('./fixtures/receipt.heic', import.meta.url))
    const jpeg = await toJpeg(heic)
    expect(pixelsIn(jpeg, 'image/jpeg')).toBe(pixelsIn(heic, 'image/heic'))
    expect((await readDocumentFile(jpeg, 'image/jpeg')).codes).toEqual([INVOICE])
  })

  it('sends the reader a photo within its limits, upright, on white', async () => {
    const wide = new Canvas(9000, 300)
    wide.getContext('2d').fillRect(0, 0, 4500, 300)
    const sent = await loadImage(await photoForReader(await wide.encode('png'), 'image/png'))
    expect([sent.width, sent.height]).toEqual([2576, 86])
    const seen = new Canvas(2576, 86).getContext('2d')
    seen.drawImage(sent, 0, 0)
    expect(seen.getImageData(100, 40, 1, 1).data[0]).toBeLessThan(10)
    expect(seen.getImageData(2400, 40, 1, 1).data[0]).toBeGreaterThan(245)

    const jpeg = await new Canvas(40, 20).encode('jpeg')
    // Orientation 6: the camera was turned on its side.
    const exif = Buffer.from('ffe1002245786966000049492a00080000000100120103000100000006000000' + '00000000', 'hex')
    const turned = await loadImage(await photoForReader(Buffer.concat([jpeg.subarray(0, 2), exif, jpeg.subarray(2)]), 'image/jpeg'))
    expect([turned.width, turned.height]).toEqual([20, 40])
  })
})

describe('reading a stored document', () => {
  let db: Db
  let vault: Vault
  let person: string
  let root: string
  beforeAll(async () => {
    db = await testDb()
    root = await mkdtemp(join(tmpdir(), 'relio-read-'))
    vault = { dir: join(root, 'documents'), key: 'k'.repeat(32), backupRunningFile: join(root, 'running') }
  })
  beforeEach(async () => {
    await emptyTables(db)
    person = (await addTaxpayer(db, { name: 'Aina', birthDate: '1990-05-01', gender: 'female' })).id
  })
  afterAll(() => rm(root, { recursive: true, force: true }))

  const add = async (bytes: Buffer) => (await saveDocument(db, vault, { personId: person, year: 2026, fileName: 'a', bytes })).id
  const row = async () => (await db.select().from(documents))[0]
  const receipt = () => pdf(['Sentosa Dental', 'Date 03/04/2026', 'Total RM 250.00'], INVOICE)

  it('fills in what it finds and leaves what the person typed alone', async () => {
    const id = await add(await receipt())
    await saveDetails(db, vault, id, { totalSen: 200_00 })
    await readDocument(db, vault, id, TODAY)
    expect(await row()).toMatchObject({ totalSen: 200_00, documentDate: '2026-04-03', invoiceUrl: INVOICE })
  })

  it('reads a locked file once its password is typed, and later ones with the same password by itself', async () => {
    const input = (line: string) => ({ personId: person, year: 2026, fileName: 'a.pdf', bytes: lockedPdf([line, 'Total RM 250.00'], 'S1234') })
    const { id } = await addDocument(db, vault, input('First'), TODAY)
    expect((await row())?.totalSen).toBeNull()
    await expect(readWithProvider(db, vault, id, ask(), TODAY)).rejects.toMatchObject({ statusCode: 423 })
    await expect(unlockDocument(db, vault, id, 'wrong', TODAY)).rejects.toThrow('does not open')
    await unlockDocument(db, vault, id, 'S1234', TODAY)
    expect((await row())?.totalSen).toBe(250_00)
    let given: string | undefined
    await readWithProvider(db, vault, id, async (question) => { given = question.password; return ask()(question) }, TODAY)
    expect(given).toBe('S1234')
    const second = await addDocument(db, vault, input('Second'), TODAY)
    expect((await db.select().from(documents)).find(d => d.id === second.id)?.totalSen).toBe(250_00)
  })

  it('never replaces typed details, however often a machine reads', async () => {
    const id = await add(await receipt())
    await saveDetails(db, vault, id, { totalSen: 200_00 })
    await readWithProvider(db, vault, id, ask({ vendor: 'First' }), TODAY)
    await readWithProvider(db, vault, id, ask({ vendor: 'Second' }), TODAY)
    expect(await row()).toMatchObject({ totalSen: 200_00, vendor: 'Second' })
  })

  it('keeps what was typed while the machine was reading', async () => {
    const id = await add(await receipt())
    await readWithProvider(db, vault, id, async (input) => {
      await saveDetails(db, vault, id, { vendor: 'Typed', year: 2025 })
      return ask()(input)
    }, TODAY)
    expect(await row()).toMatchObject({ vendor: 'Typed', totalSen: 250_00, year: 2025 })
    expect(await db.select().from(claims)).toHaveLength(0)
  })

  it('suggests one claim when it is read twice at once', async () => {
    const id = await add(await receipt())
    await Promise.all([readWithProvider(db, vault, id, ask(), TODAY), readWithProvider(db, vault, id, ask(), TODAY)])
    expect(await db.select().from(claims)).toHaveLength(1)
  })

  it('keeps a file it cannot read', async () => {
    const id = await add(Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.from('broken')]))
    await readDocument(db, vault, id, TODAY)
    expect(await row()).toMatchObject({ id, totalSen: null })
  })

  const answer = { kind: 'receipt', vendor: 'Sentosa Dental', date: '2026-04-03', total: '250.00', currency: 'MYR', reliefCode: 'MEDICAL_DENTAL', premiums: [], pay: null } as const
  const ask = (over: Partial<Awaited<ReturnType<AskModel>>> = {}): AskModel => async () => ({ ...answer, ...over })

  it('keeps the number printed on a receipt, and a later reading that finds none leaves it', async () => {
    const id = await add(await receipt())
    await readWithProvider(db, vault, id, ask(), TODAY)
    // Read before the number was kept: reading it again fills it in.
    expect(await row()).toMatchObject({ kind: 'receipt', reference: null })
    await readWithProvider(db, vault, id, ask({ reference: '  INV-20481  ' }), TODAY)
    expect(await row()).toMatchObject({ reference: 'INV-20481' })
    await readWithProvider(db, vault, id, ask({ reference: null }), TODAY)
    expect(await row()).toMatchObject({ reference: 'INV-20481' })
  })

  it('keeps no such number for anything that is not a receipt', async () => {
    const id = await add(await receipt())
    await readWithProvider(db, vault, id, ask({ kind: 'other', reliefCode: null, reference: 'REF-1' }), TODAY)
    expect(await row()).toMatchObject({ kind: 'other', reference: null })
  })

  it('fills in self when reading a single person’s dental receipt with no children', async () => {
    await savePersonYear(db, person, 2026, { maritalStatus: 'single' })
    await readWithProvider(db, vault, await add(await receipt()), ask(), TODAY)
    // Not saved on the suggestion: it is “Me” for as long as that is the only answer, and asked once it is not.
    expect(await db.select().from(claims)).toMatchObject([{ claimant: null, status: 'suggested' }])
    const view = await yearView(db, person, 2026, TODAY)
    expect(view.claims).toMatchObject([{ claimant: 'self' }])
    expect(view.questions).not.toContainEqual({ key: 'claimant' })
  })

  it('suggests a claim that does not count until it is confirmed', async () => {
    const id = await add(await receipt())
    const result = await readWithProvider(db, vault, id, ask(), TODAY)
    expect(await row()).toMatchObject({ vendor: 'Sentosa Dental', totalSen: 250_00 })
    expect(await db.select().from(claims)).toMatchObject([{ code: 'MEDICAL_DENTAL', amountSen: 250_00, status: 'suggested', year: 2026, personId: person }])
    expect(result.code).toBe('MEDICAL_DENTAL')
    expect((await yearView(db, person, 2026, TODAY)).questions).toMatchObject([{ key: 'claimant' }])
    await updateClaim(db, result.claimIds[0]!, { claimant: 'self' })
    const view = await yearView(db, person, 2026, TODAY)
    expect(view.possible.reliefSen - view.confirmed.reliefSen).toBe(250_00)
  })

  it('suggests a claim once, however often the receipt is read', async () => {
    const id = await add(await receipt())
    await readWithProvider(db, vault, id, ask(), TODAY)
    await readWithProvider(db, vault, id, ask(), TODAY)
    expect(await db.select().from(claims)).toHaveLength(1)
  })

  it('suggests no claim from a tax payment, read as one or marked as one', async () => {
    const id = await add(await receipt())
    const result = await readWithProvider(db, vault, id, ask({ kind: 'tax', vendor: 'LHDN', total: '317.50' }), TODAY)
    expect(result).toMatchObject({ code: null, claimIds: [] })
    expect(await row()).toMatchObject({ kind: 'tax', vendor: 'LHDN', totalSen: 317_50 })
    const other = await add(await pdf(['Bayaran cukai', 'Date 05/04/2026', 'Total RM 900.00']))
    await saveDetails(db, vault, other, { kind: 'tax' })
    const premium = { label: 'Medical card', kind: 'medical', insured: 'self', amount: '900.00' } as const
    expect(await readWithProvider(db, vault, other, ask({ premiums: [premium] }), TODAY)).toMatchObject({ claimIds: [], unfiled: [{ label: 'Medical card' }] })
    expect(await db.select().from(claims)).toHaveLength(0)
    expect((await yearView(db, person, 2026, TODAY)).unsorted).toEqual([])
  })

  it('keeps a document from the tax office as a tax payment when the reading calls it a receipt, unless the person did', async () => {
    const id = await add(await receipt())
    const result = await readWithProvider(db, vault, id, ask({ vendor: 'Lembaga Hasil Dalam Negeri Malaysia', reliefCode: 'LIFESTYLE' }), TODAY)
    expect(result).toMatchObject({ kind: 'tax', code: null, claimIds: [] })
    expect(await row()).toMatchObject({ kind: 'tax' })
    // A staff co-operative named after the tax office sells things, and the person marking a receipt decides.
    const coop = await add(await pdf(['Koperasi', 'Date 05/04/2026', 'Total RM 80.00']))
    expect(await readWithProvider(db, vault, coop, ask({ vendor: 'Koperasi Kakitangan LHDN Berhad', total: '80.00', reliefCode: 'LIFESTYLE' }), TODAY)).toMatchObject({ kind: 'receipt', code: 'LIFESTYLE' })
    const marked = await add(await pdf(['Buku panduan', 'Date 06/04/2026', 'Total RM 30.00']))
    await saveDetails(db, vault, marked, { kind: 'receipt' })
    expect(await readWithProvider(db, vault, marked, ask({ vendor: 'LHDN', total: '30.00', reliefCode: 'LIFESTYLE' }), TODAY)).toMatchObject({ kind: 'receipt', code: 'LIFESTYLE' })
  })

  it('suggests no claim without an amount, or when the person chose another year than its date', async () => {
    const id = await add(await pdf(['Sentosa Dental']))
    await readWithProvider(db, vault, id, ask({ total: null }), TODAY)
    await saveDetails(db, vault, id, { year: 2026 })
    await readWithProvider(db, vault, id, ask({ date: '2025-04-03' }), TODAY)
    expect(await row()).toMatchObject({ year: 2026 })
    expect(await db.select().from(claims)).toHaveLength(0)
  })

  describe('the year it is filed under', () => {
    const dated = async (line: string) => ({ personId: person, year: 2026, fileName: 'a.pdf', bytes: await pdf([line, 'Total RM 250.00']) })
    const pay = (year: string | null, form: 'EA' | 'payslip' = 'payslip') => ({ employer: 'Contoh Sdn Bhd', employerTaxNo: null, employerEpfNo: null, form, period: null, year, gross: '5000.00', basic: null, pcb: null, epf: null, socso: null })

    it('is the year of the date on it, not the year it was added to', async () => {
      const saved = await addDocument(db, vault, await dated('Payslip 31 Dec 2025'), TODAY)
      expect(saved.year).toBe(2025)
      expect(await row()).toMatchObject({ year: 2025, documentDate: '2025-12-31' })
    })

    it('stays when there are no rules for the year of its date', async () => {
      expect((await addDocument(db, vault, await dated('Member since 01/02/2015'), TODAY)).year).toBe(2026)
    })

    it('is the year a payslip or EA form is for, not the day it was printed', async () => {
      const id = await add(await receipt())
      const result = await readWithProvider(db, vault, id, ask({ kind: 'income', date: '2026-02-20', reliefCode: null, pay: pay('2025', 'EA') }), TODAY)
      expect(result.year).toBe(2025)
      expect(await row()).toMatchObject({ year: 2025, documentDate: '2026-02-20' })
    })

    it('moves though it is attached to an income, and never to a year still to come', async () => {
      const id = await add(await receipt())
      const income = { kind: 'income', reliefCode: null } as const
      await readWithProvider(db, vault, id, ask({ ...income, date: '2026-01-31', pay: pay('2027') }), TODAY)
      expect(await row()).toMatchObject({ year: 2026 })
      const [source] = await db.insert(incomeSources).values({ personId: person, kind: 'job', name: 'Contoh', startDate: '2025-01-01' }).returning()
      await linkToSource(db, id, source!.id)
      await readWithProvider(db, vault, id, ask({ ...income, date: '2025-12-31', pay: pay(null) }), TODAY)
      expect(await row()).toMatchObject({ year: 2025 })
    })

    it('stays where a person put it', async () => {
      const id = await add(await receipt())
      await saveDetails(db, vault, id, { year: 2024 })
      await readWithProvider(db, vault, id, ask(), TODAY)
      expect(await row()).toMatchObject({ year: 2024 })
    })

    it('stays once a claim uses it', async () => {
      const id = await add(await receipt())
      await readWithProvider(db, vault, id, ask(), TODAY)
      await readWithProvider(db, vault, id, ask({ date: '2025-04-03' }), TODAY)
      expect(await row()).toMatchObject({ year: 2026 })
    })

    it('decides which year the receipt is read for, and where its claim goes', async () => {
      const id = await add(await receipt())
      const asked: number[] = []
      const result = await readWithProvider(db, vault, id, async (question) => {
        asked.push(question.year)
        return ask({ date: '2025-04-03' })(question)
      }, TODAY)
      expect(asked).toEqual([2026, 2025])
      expect(result).toMatchObject({ year: 2025, code: 'MEDICAL_DENTAL' })
      expect(await db.select().from(claims)).toMatchObject([{ year: 2025, status: 'suggested' }])
    })
  })

  it('neither offers nor files a relief that is switched off', async () => {
    await saveChange(db, 2026, { action: 'off', target: 'MEDICAL_DENTAL' })
    const id = await add(await pdf(['Sentosa Dental']))
    let offered: string[] = []
    const result = await readWithProvider(db, vault, id, async (q) => {
      offered = q.reliefs.map(r => r.code)
      return ask()(q)
    }, TODAY)
    expect(offered).toContain('LIFESTYLE')
    expect(offered).not.toContain('MEDICAL_DENTAL')
    expect(result).toMatchObject({ code: null, claimIds: [] })
  })

  it('drops answers that cannot be true', async () => {
    const id = await add(await receipt())
    const result = await readWithProvider(db, vault, id, ask({ reliefCode: 'NOT_A_RELIEF', date: '2026-02-31', total: '-5', vendor: ' ' }), TODAY)
    expect(result.code).toBeNull()
    expect(await row()).toMatchObject({ documentDate: null, totalSen: null, vendor: null })
    await readWithProvider(db, vault, id, ask({ currency: 'USD' }), TODAY)
    expect((await row())?.totalSen).toBeNull()
  })

  describe('an insurance statement', () => {
    type Premium = Awaited<ReturnType<AskModel>>['premiums'][number]
    const premium = (label: string, kind: Premium['kind'], amount: string, insured: Premium['insured'] = 'self'): Premium => ({ label, kind, amount, insured })
    const life = premium('Life cover', 'life', '1,800.00')
    const card = premium('Medical card', 'medical', 'RM 2,400.00', 'spouse')
    const statement = (premiums: Premium[], over: Parameters<typeof ask>[0] = {}): AskModel =>
      ask({ vendor: 'Contoh Life', date: '2026-12-01', total: '4320.00', reliefCode: null, premiums, ...over })
    const read = async (reply: AskModel, id?: string) => readWithProvider(db, vault, id ?? await add(await receipt()), reply, TODAY)
    const filed = async () => (await db.select().from(claims)).map(c => [c.code, c.amountSen, c.note, c.status]).sort()

    it('is split by what each premium buys', async () => {
      const id = await add(await receipt())
      const result = await read(statement([life, card, premium('Waiver rider', 'waiver', '120.00')]), id)
      expect(await filed()).toEqual([
        ['INSURANCE_EDU_MEDICAL', 2400_00, 'Medical card', 'suggested'],
        ['LIFE_INSURANCE', 1800_00, 'Life cover', 'suggested'],
      ])
      expect(result).toMatchObject({ code: 'LIFE_INSURANCE', pay: null, unfiled: [{ label: 'Waiver rider', amountSen: 120_00, ask: null }] })
      expect(result.claimIds).toHaveLength(2)
      expect(result.premiums).toHaveLength(3)
      expect(result.premiums[1]).toEqual({ label: 'Medical card', kind: 'medical', insured: 'spouse', amountSen: 2400_00 })
      const { claims: shown } = await yearView(db, person, 2026, TODAY)
      expect(shown.map(c => c.documentIds)).toEqual([[id], [id]])
    })

    it('keeps two premiums under one relief apart, and files 60% of a package', async () => {
      await read(statement([card, premium('Critical illness', 'criticalIllness', '2400.00'), premium('Term and critical illness', 'criticalIllnessPackage', '100.00')]))
      expect((await filed()).map(c => c[1]).sort()).toEqual([2400_00, 2400_00, 60_00].sort())
    })

    it('says when a premium’s relief is switched off', async () => {
      await saveChange(db, 2026, { action: 'off', target: 'LIFE_INSURANCE' })
      const result = await read(statement([premium('Life', 'life', '2000.00')]))
      expect(result).toMatchObject({ claimIds: [], unfiled: [{ label: 'Life', reason: expect.stringContaining('switched off in your 2026 rules') }] })
    })

    it('never files its whole total under one relief', async () => {
      const result = await read(statement([premium('Total premium', 'unsplit', '4320.00')], { reliefCode: 'LIFE_INSURANCE' }))
      expect(result).toMatchObject({ code: null, claimIds: [], unfiled: [{ label: 'Total premium', amountSen: 4320_00 }] })
      expect(result.unfiled[0]?.ask).toMatch(/How much/)
      for (const reliefCode of ['LIFE_INSURANCE', 'INSURANCE_EDU_MEDICAL']) {
        const again = await add(await pdf([reliefCode]))
        expect(await read(statement([], { reliefCode }), again)).toMatchObject({ code: null, claimIds: [] })
      }
      expect(await filed()).toEqual([])
    })

    it('asks who is covered when it is not printed', async () => {
      const result = await read(statement([{ ...card, insured: null }]))
      expect(result.unfiled[0]?.ask).toMatch(/Who is covered/)
      expect(await filed()).toEqual([])
    })

    it('leaves out an amount it cannot read, and a premium of nothing', async () => {
      const result = await read(statement([premium('Life cover', 'life', 'see page 2'), premium('Free cover', 'life', '0.00')]))
      expect(result).toMatchObject({ premiums: [], claimIds: [], unfiled: [{ label: 'Life cover', amountSen: null, ask: null }] })
      expect(result.unfiled).toHaveLength(1)
      const foreign = await read(statement([life], { currency: 'SGD' }), await add(await pdf(['SGD'])))
      expect(foreign).toMatchObject({ premiums: [], claimIds: [], unfiled: [{ amountSen: null }] })
    })

    it('is filed in its own year', async () => {
      expect(await read(statement([life], { date: '2025-12-31' }))).toMatchObject({ year: 2025, code: 'LIFE_INSURANCE', unfiled: [] })
      expect(await db.select().from(claims)).toMatchObject([{ year: 2025 }])
    })

    it('files nothing when the person chose another year, and says so', async () => {
      const id = await add(await receipt())
      await saveDetails(db, vault, id, { year: 2026 })
      const result = await read(statement([life], { date: '2025-12-31' }), id)
      expect(result).toMatchObject({ code: null, claimIds: [], unfiled: [{ label: 'Life cover', reason: expect.stringContaining('2025') }] })
      expect(await filed()).toEqual([])
    })

    it('is read again for the year it was changed to, and files nothing if that changes too', async () => {
      const id = await add(await receipt())
      const result = await read(async (question) => {
        await saveDetails(db, vault, id, { year: question.year - 1 })
        return statement([life], { date: null })(question)
      }, id)
      expect(result).toMatchObject({ claimIds: [], unfiled: [{ label: 'Life cover' }] })
      expect(await filed()).toEqual([])
    })

    it('files nothing from a document in the bin', async () => {
      const id = await add(await receipt())
      await db.update(documents).set({ binnedAt: new Date() })
      expect(await read(statement([life]), id)).toMatchObject({ claimIds: [], unfiled: [{ label: 'Life cover' }] })
      expect(await filed()).toEqual([])
    })

    it('files nothing from what the person says is income', async () => {
      const id = await add(await receipt())
      await saveDetails(db, vault, id, { kind: 'income' })
      expect(await read(statement([card]), id)).toMatchObject({ claimIds: [], unfiled: [{ label: 'Medical card' }] })
      expect(await row()).toMatchObject({ kind: 'income' })
    })

    it('counts as a receipt even when the machine calls it something else', async () => {
      await read(statement([life], { kind: 'other' }))
      expect(await filed()).toHaveLength(1)
    })

    it('files each premium once, however often it is read', async () => {
      const id = await add(await receipt())
      await read(statement([life]), id)
      // A line the first reading missed is suggested by the next, and the line already filed is not filed again.
      expect((await read(statement([life, card]), id)).claimIds).toHaveLength(1)
      expect(await read(statement([life, card]), id)).toMatchObject({ claimIds: [], unfiled: [] })
      expect(await filed()).toHaveLength(2)
    })

    it('adds nothing to a document a claim was entered for by hand', async () => {
      const id = await add(await receipt())
      await addClaim(db, { personId: person, year: 2026, code: 'LIFE_INSURANCE', amountSen: 4200_00, claimant: 'self', status: 'confirmed', documentIds: [id] })
      expect(await read(statement([life, card]), id)).toMatchObject({ claimIds: [], unfiled: [{ label: 'Life cover', reason: expect.stringContaining('already used') }, { label: 'Medical card' }] })
      expect(await filed()).toHaveLength(1)
    })
  })

  it('says which year it is asking about, and leaves insurance to the premiums', async () => {
    const id = await add(await receipt())
    await readWithProvider(db, vault, id, async (question) => {
      expect(question.year).toBe(2026)
      const codes = question.reliefs.map(r => r.code)
      expect(codes).toContain('PRS_ANNUITY')
      expect(codes).not.toContain('LIFE_INSURANCE')
      expect(codes).not.toContain('INSURANCE_EDU_MEDICAL')
      return ask()(question)
    }, TODAY)
  })

  it('reads pay figures without filing anything', async () => {
    const pay = { employer: ' Contoh Sdn Bhd ', form: 'EA', period: null, year: '2025', gross: 'RM 72,000.00', pcb: '2,310.40', epf: '7920', socso: 'n/a' } as const
    const income = ask({ kind: 'income', total: null, reliefCode: null, pay })
    const id = await add(await receipt())
    expect(await readWithProvider(db, vault, id, income, TODAY)).toEqual({
      year: 2025, kind: 'income', code: null, claimIds: [], unfiled: [], premiums: [],
      pay: { employer: 'Contoh Sdn Bhd', form: 'EA', period: null, year: 2025, totalSen: 72_000_00, pcbSen: 2310_40, epfSen: 7920_00, socsoSen: null, basicSen: null, employerTaxNo: null, employerEpfNo: null },
      shortfall: null,
    })
    const empty = ask({ pay: { employer: null, employerTaxNo: null, employerEpfNo: null, form: 'other', period: null, year: null, gross: null, basic: null, pcb: null, epf: null, socso: null } })
    expect((await readWithProvider(db, vault, id, empty, TODAY)).pay).toBeNull()
    expect(await row()).toMatchObject({ kind: 'income' })
  })

  describe('the figures on a payslip', () => {
    const slip = { employer: 'Contoso Sdn Bhd', employerTaxNo: null, employerEpfNo: null, form: 'payslip', period: '2025-12', year: '2025', gross: '7000.00', basic: null, pcb: '317.50', epf: '770.00', socso: '41.65' } as const
    const payslip = (over: Partial<Awaited<ReturnType<AskModel>>> = {}) => ask({ kind: 'income', vendor: 'Contoso Sdn Bhd', date: '2025-12-31', total: '5870.85', reliefCode: null, pay: slip, ...over })
    const kept = () => db.select().from(documentPay)

    it('include the basic salary and the employer\u2019s numbers when the payslip prints them, letters and digits only', async () => {
      const id = await add(await receipt())
      const printed = { ...slip, gross: '7400.00', basic: 'RM 7,000.00', employerTaxNo: 'E 91-0000 0000', employerEpfNo: '0191 00000' }
      const result = await readWithProvider(db, vault, id, payslip({ pay: printed }), TODAY)
      expect(result.pay).toMatchObject({ totalSen: 7400_00, basicSen: 7000_00, employerTaxNo: 'E9100000000', employerEpfNo: '019100000' })
      expect(await kept()).toMatchObject([{ grossSen: 7400_00, basicSen: 7000_00, employerTaxNo: 'E9100000000', employerEpfNo: '019100000', detailsRead: true }])
      // Words where a number should be, a basic of nothing, and a yearly statement have none.
      await readWithProvider(db, vault, id, payslip({ pay: { ...slip, basic: '0.00', employerTaxNo: 'N/A', employerEpfNo: 'see below' } }), TODAY)
      expect(await kept()).toMatchObject([{ basicSen: null, employerTaxNo: null, employerEpfNo: null }])
      await readWithProvider(db, vault, id, payslip({ pay: { ...printed, form: 'EA', period: null } }), TODAY)
      expect(await kept()).toMatchObject([{ form: 'EA', basicSen: null, employerTaxNo: 'E9100000000' }])
    })

    it('fill in a payslip read before they were kept, when it is read again', async () => {
      const id = await add(await receipt())
      await db.update(documents).set({ kind: 'income' })
      await db.insert(documentPay).values({ documentId: id, form: 'payslip', period: '2025-12', year: 2025, employer: 'Contoso Sdn Bhd', grossSen: 7000_00, pcbSen: 317_50, epfSen: 770_00, socsoSen: 41_65 })
      expect(await kept()).toMatchObject([{ basicSen: null, detailsRead: false }])
      await readWithProvider(db, vault, id, payslip({ pay: { ...slip, basic: '6500.00', employerTaxNo: 'E9100000000' } }), TODAY)
      expect(await kept()).toMatchObject([{ grossSen: 7000_00, basicSen: 6500_00, employerTaxNo: 'E9100000000', detailsRead: true }])
    })

    it('are kept with the document', async () => {
      const id = await add(await receipt())
      const result = await readWithProvider(db, vault, id, payslip(), TODAY)
      expect(await kept()).toEqual([{
        documentId: id, form: 'payslip', period: '2025-12', year: 2025, employer: 'Contoso Sdn Bhd', grossSen: 7000_00, pcbSen: 317_50, epfSen: 770_00, socsoSen: 41_65,
        basicSen: null, employerTaxNo: null, employerEpfNo: null, detailsRead: true, readAt: expect.any(Date), typed: false,
      }])
      expect(result.pay).toMatchObject({ period: '2025-12', totalSen: 7000_00 })
      // The total on a payslip is what was paid out, which is not the pay.
      expect(await row()).toMatchObject({ totalSen: 5870_85 })
    })

    it('keep a printed zero as zero and a figure that was not read as nothing, so the two are never mixed up', async () => {
      const id = await add(await receipt())
      // Pay under the threshold: no tax taken, and the payslip says so. The SOCSO line could not be read.
      const result = await readWithProvider(db, vault, id, payslip({ pay: { ...slip, gross: '2800.00', pcb: '0.00', epf: '0', socso: null } }), TODAY)
      expect(await kept()).toMatchObject([{ grossSen: 2800_00, pcbSen: 0, epfSen: 0, socsoSen: null }])
      expect(result.pay).toMatchObject({ pcbSen: 0, epfSen: 0, socsoSen: null })
      // Words where a number should be are not a figure either.
      await readWithProvider(db, vault, id, payslip({ pay: { ...slip, pcb: 'N/A', epf: '', socso: '-' } }), TODAY)
      expect(await kept()).toMatchObject([{ pcbSen: null, epfSen: null, socsoSen: null }])
    })

    it('are replaced by a newer reading', async () => {
      const id = await add(await receipt())
      await readWithProvider(db, vault, id, payslip(), TODAY)
      // As if the first reading was a while ago.
      await db.update(documentPay).set({ readAt: new Date('2026-01-01T00:00:00Z') })
      await readWithProvider(db, vault, id, payslip({ pay: { ...slip, pcb: '320.00', socso: null } }), TODAY)
      expect(await kept()).toMatchObject([{ documentId: id, pcbSen: 320_00, epfSen: 770_00, socsoSen: null }])
      // Of two payslips for one month, the one read last is the one counted.
      expect((await kept())[0]?.readAt.getTime()).toBeGreaterThan(new Date('2026-01-01T00:00:00Z').getTime())
    })

    it('stay when a later reading finds none, until the document is no longer income', async () => {
      const id = await add(await receipt())
      await readWithProvider(db, vault, id, payslip(), TODAY)
      await readWithProvider(db, vault, id, payslip({ pay: null }), TODAY)
      expect(await kept()).toMatchObject([{ pcbSen: 317_50 }])
      await saveDetails(db, vault, id, { kind: 'receipt' })
      await readWithProvider(db, vault, id, payslip({ pay: null }), TODAY)
      expect(await kept()).toEqual([])
    })

    it('are not kept for a document the person says is not income', async () => {
      const id = await add(await receipt())
      await saveDetails(db, vault, id, { kind: 'other' })
      await readWithProvider(db, vault, id, payslip(), TODAY)
      expect(await kept()).toEqual([])
    })

    it('are not kept in another currency', async () => {
      const id = await add(await receipt())
      await readWithProvider(db, vault, id, payslip({ currency: 'SGD' }), TODAY)
      expect(await kept()).toEqual([])
    })

    it('are for the month of the date on a payslip when the reading names no month', async () => {
      const id = await add(await receipt())
      await readWithProvider(db, vault, id, payslip({ pay: { ...slip, period: null } }), TODAY)
      expect(await kept()).toMatchObject([{ period: '2025-12', year: 2025 }])
      await readWithProvider(db, vault, id, payslip({ pay: { ...slip, period: 'December' } }), TODAY)
      expect(await kept()).toMatchObject([{ period: '2025-12' }])
    })

    it('have no month when the date is in another year than the pay, or on a yearly statement', async () => {
      const id = await add(await receipt())
      await readWithProvider(db, vault, id, payslip({ date: '2026-01-05', pay: { ...slip, period: null } }), TODAY)
      expect(await kept()).toMatchObject([{ period: null, year: 2025 }])
      await readWithProvider(db, vault, id, payslip({ pay: { ...slip, form: 'EA', period: '2025-12' } }), TODAY)
      expect(await kept()).toMatchObject([{ form: 'EA', period: null, year: 2025 }])
    })

    it('go when the document is deleted', async () => {
      const id = await add(await receipt())
      await readWithProvider(db, vault, id, payslip(), TODAY)
      await db.delete(documents)
      expect(await kept()).toEqual([])
    })
  })
})
