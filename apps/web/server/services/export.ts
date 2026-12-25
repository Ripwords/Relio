import type { Assessment, ReliefResult } from '@relio/tax-engine'
import { and, asc, desc, eq, isNull } from 'drizzle-orm'
import { Zip, ZipDeflate, ZipPassThrough } from 'fflate'
import type { Db } from '../../db/client'
import { documents, filings } from '../../db/schema'
import { extensionOf, sniff } from '../lib/sniff'
import { summaryPdf, type SummaryLine } from '../lib/summary-pdf'
import { listDocuments, openDocument, type DocumentItem, type Vault } from './documents'
import { yearView, type YearView } from './year'

const ringgit = (sen: number): string => (sen / 100).toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

/** Text starting like a formula is quoted, or a spreadsheet would run it. */
function cell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value
  return /[",\r\n]/.test(safe) || safe !== value ? `"${safe.replaceAll('"', '""')}"` : safe
}

const kindName = { receipt: 'Receipt', income: 'Income', other: 'Other' } as const

function fileNameOf(item: DocumentItem, sha256: string, extension: string): string {
  const label = (item.vendor ?? item.fileName.replace(/\.[^.]+$/, '')).normalize('NFC').replace(/[^\p{L}\p{M}\p{N} ]+/gu, ' ')
    .replace(/\s+/g, ' ').trim().slice(0, 60) || 'Document'
  // The end of the hash keeps two receipts from one shop on one day apart.
  return `originals/${item.documentDate ?? item.receivedOn} ${label} ${sha256.slice(0, 8)}.${extension}`
}

const used = (list: ReliefResult[], depth = 0): SummaryLine[] => list.filter(r => r.allowedSen > 0).flatMap(r => [
  { kind: 'row' as const, text: `${'    '.repeat(depth)}${r.name}`, value: ringgit(r.allowedSen) },
  ...used(r.children, depth + 1),
])

function summary(view: YearView, assessment: Assessment, filedOn: string | null, sources: { name: string, sen: number }[]): SummaryLine[] {
  const a = assessment
  const rebates: [string, number][] = [
    ['Rebate for yourself', a.rebates.selfSen], ['Rebate for your spouse', a.rebates.spouseSen],
    ['Zakat', a.rebates.zakatSen], ['Departure levy', a.rebates.levySen],
  ]
  const row = (text: string, sen: number, kind: 'row' | 'total' = 'row'): SummaryLine => ({ kind, text, value: ringgit(sen) })
  const counted = new Set(a.claims.filter(c => c.status === 'counted').map(c => c.id))
  const left = filedOn ? [] : view.claims.filter(c => !counted.has(c.id))
  return [
    { kind: 'title', text: `${view.person.name}, year of assessment ${view.year}` },
    { kind: 'note', text: filedOn ? `Figures as filed on ${filedOn}.` : 'An estimate. This year is not marked as filed.' },
    ...(view.filed?.type === 'jointWithSpouse'
      ? [{ kind: 'note' as const, text: 'Filed together, on your spouse’s return. The figures below are for you alone.' }]
      : []),
    { kind: 'note', text: 'All amounts are in ringgit.' },
    { kind: 'heading', text: 'Income' },
    ...sources.map(s => row(s.name, s.sen)), row('Total income', a.incomeSen, 'total'),
    { kind: 'heading', text: 'Reliefs' },
    ...used(a.reliefs), row('Total reliefs', a.reliefSen, 'total'),
    ...(left.length ? [{ kind: 'heading' as const, text: 'Recorded but not counted' }, ...left.map(c => row(c.name, c.amountSen))] : []),
    { kind: 'heading', text: 'Tax' },
    ...(a.donations.allowedSen ? [row('Approved donations', a.donations.allowedSen)] : []),
    row('Chargeable income', a.chargeableSen), row('Tax before rebates', a.bandTaxSen),
    ...rebates.filter(([, sen]) => sen > 0).map(([name, sen]) => row(name, -sen)),
    row('Tax for the year', a.taxSen, 'total'),
  ]
}

/** One person's year as a ZIP. Everything is checked before the first byte, so a download is never quietly short. */
export async function* exportYear(db: Db, vault: Vault, personId: string, year: number, today: string): AsyncGenerator<Uint8Array> {
  const view = await yearView(db, personId, year, today)
  const items = await listDocuments(db, vault, { personId, year })
  const hashes = new Map((await db.select({ id: documents.id, sha256: documents.sha256 }).from(documents)
    .where(and(eq(documents.personId, personId), eq(documents.year, year), isNull(documents.binnedAt))).orderBy(asc(documents.id)))
    .map(d => [d.id, d.sha256]))
  const names = new Map<string, string>()
  for (const item of items) {
    const { bytes } = await openDocument(db, vault, item.id)
    const mime = sniff(bytes)
    names.set(item.id, fileNameOf(item, hashes.get(item.id) ?? '', mime ? extensionOf[mime] : 'bin'))
  }
  const [filing] = await db.select().from(filings).where(and(eq(filings.personId, personId), eq(filings.year, year)))
    .orderBy(desc(filings.version)).limit(1)
  const claimName = new Map(view.claims.map(c => [c.id, c.name]))

  const index = [
    ['File', 'Type', 'From', 'Date', 'Total (RM)', 'Used for', 'Added on', 'E-invoice'],
    ...items.map(i => [
      names.get(i.id) ?? '', i.kind ? kindName[i.kind] : '', i.vendor ?? '', i.documentDate ?? '',
      i.totalSen === null ? '' : (i.totalSen / 100).toFixed(2),
      [...i.claims.map(c => claimName.get(c.id) ?? c.code), ...i.sources.map(s => s.name)].join('; '), i.receivedOn, i.invoiceUrl ?? '',
    ]),
  ].map(r => r.map(cell).join(',')).join('\r\n')
  const sums = items.map(i => `${hashes.get(i.id)}  ${names.get(i.id)}\n`).join('')
  const pdf = summaryPdf(`${view.person.name} ${year}`, summary(
    view, filing?.snapshot.assessment ?? view.confirmed, filing?.filedOn ?? null, filing?.snapshot.sources ?? view.sources))

  const ready: Uint8Array[] = []
  let failed: Error | null = null
  const zip = new Zip((error, chunk) => {
    if (error) failed = error
    else ready.push(chunk)
  })
  const flush = function* (): Generator<Uint8Array> {
    if (failed) throw failed
    yield* ready.splice(0)
  }
  const addText = (name: string, bytes: Uint8Array): void => {
    const file = new ZipDeflate(name)
    zip.add(file)
    file.push(bytes, true)
  }
  addText('summary.pdf', pdf)
  addText('index.csv', Buffer.from(`\uFEFF${index}\r\n`))
  addText('SHA256SUMS', Buffer.from(sums))
  yield* flush()
  for (const item of items) {
    const file = new ZipPassThrough(names.get(item.id) ?? item.id)
    zip.add(file)
    file.push((await openDocument(db, vault, item.id)).bytes, true)
    yield* flush()
  }
  zip.end()
  yield* flush()
}
