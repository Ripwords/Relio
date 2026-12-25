import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Canvas, PDFDocument, loadImage } from '@napi-rs/canvas'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '../db/client'
import { claims, documents, settings } from '../db/schema'
import { photoForReader, shrink, toJpeg } from '../server/lib/photo'
import { readFile as readDocumentFile } from '../server/lib/read-file'
import { pixelsIn } from '../server/lib/image-size'
import { invoiceUrlIn, receiptDetails } from '../server/lib/receipt-text'
import type { AskModel } from '../server/lib/ask-model'
import { saveDetails, saveDocument, type Vault } from '../server/services/documents'
import { addTaxpayer } from '../server/services/people'
import { readDocument, readWithProvider } from '../server/services/reading'
import { yearView } from '../server/services/year'
import { providerKey, setProviderKey } from '../server/services/settings'
import { emptyTables, testDb } from './db'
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

  const answer = { kind: 'receipt', vendor: 'Sentosa Dental', date: '2026-04-03', total: '250.00', currency: 'MYR', reliefCode: 'MEDICAL_DENTAL' } as const
  const ask = (over: Partial<Awaited<ReturnType<AskModel>>> = {}): AskModel => async () => ({ ...answer, ...over })

  it('suggests a claim that does not count until it is confirmed', async () => {
    const id = await add(await receipt())
    const result = await readWithProvider(db, vault, id, ask(), TODAY)
    expect(await row()).toMatchObject({ vendor: 'Sentosa Dental', totalSen: 250_00 })
    expect(await db.select().from(claims)).toMatchObject([{ code: 'MEDICAL_DENTAL', amountSen: 250_00, status: 'suggested', year: 2026, personId: person }])
    expect(result.code).toBe('MEDICAL_DENTAL')
    expect((await yearView(db, person, 2026, TODAY)).questions).toMatchObject([{ key: 'claimant' }])
    await db.update(claims).set({ claimant: 'self' })
    const view = await yearView(db, person, 2026, TODAY)
    expect(view.possible.reliefSen - view.confirmed.reliefSen).toBe(250_00)
  })

  it('suggests a claim once, however often the receipt is read', async () => {
    const id = await add(await receipt())
    await readWithProvider(db, vault, id, ask(), TODAY)
    await readWithProvider(db, vault, id, ask(), TODAY)
    expect(await db.select().from(claims)).toHaveLength(1)
  })

  it('suggests no claim without an amount, or for a receipt from another year', async () => {
    const id = await add(await pdf(['Sentosa Dental']))
    await readWithProvider(db, vault, id, ask({ total: null }), TODAY)
    await readWithProvider(db, vault, id, ask({ date: '2025-04-03' }), TODAY)
    expect(await db.select().from(claims)).toHaveLength(0)
  })

  it('drops answers that cannot be true', async () => {
    const id = await add(await receipt())
    const result = await readWithProvider(db, vault, id, ask({ reliefCode: 'NOT_A_RELIEF', date: '2026-02-31', total: '-5', vendor: ' ' }), TODAY)
    expect(result.code).toBeNull()
    expect(await row()).toMatchObject({ documentDate: null, totalSen: null, vendor: null })
    await readWithProvider(db, vault, id, ask({ currency: 'USD' }), TODAY)
    expect((await row())?.totalSen).toBeNull()
  })

  it('stores the provider key encrypted, and forgets it on request', async () => {
    await setProviderKey(db, 'sk-ant-secret-value', vault.key)
    expect(JSON.stringify(await db.select().from(settings))).not.toContain('secret-value')
    expect(await providerKey(db, vault.key)).toBe('sk-ant-secret-value')
    await setProviderKey(db, null, vault.key)
    expect(await providerKey(db, vault.key)).toBeNull()
  })
})
