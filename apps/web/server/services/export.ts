import type { Assessment, ReliefResult } from '@relio/tax-engine'
import { and, asc, desc, eq, isNull, ne } from 'drizzle-orm'
import { Zip, ZipDeflate, ZipPassThrough } from 'fflate'
import type { Db } from '../../db/client'
import { documents, filings } from '../../db/schema'
import { payIn } from '../../shared/pay'
import { extensionOf, sniff } from '../lib/sniff'
import { summaryPdf, type SummaryLine } from '../lib/summary-pdf'
import { found } from './common'
import { listDocuments, openDocument, type DocumentItem, type Vault } from './documents'
import type { FiledSnapshot } from './filing'
import { listPeople } from './people'
import { changedRuleNames } from './rules'
import { yearView, type YearView } from './year'

const ringgit = (sen: number): string => (sen / 100).toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

/** Text starting like a formula is quoted, or a spreadsheet would run it. */
function cell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value
  return /[",\r\n]/.test(safe) || safe !== value ? `"${safe.replaceAll('"', '""')}"` : safe
}

const csv = (rows: string[][]): Uint8Array => Buffer.from(`\uFEFF${rows.map(r => r.map(cell).join(',')).join('\r\n')}\r\n`)
const plain = (sen: number): string => (sen / 100).toFixed(2)

const eventName = { rate: 'Monthly pay from', bonus: 'Bonus', paid: 'Payment', cost: 'Cost' } as const

function incomeRows({ sources, year }: YearView): string[][] {
  return [
    ['Income', 'Type', 'Date', 'For', 'Amount (RM)'],
    ...sources.flatMap(s => [
      ...payIn(year, s).map(p => [s.name, eventName.rate, p.from, '', plain(p.line.monthlySen)]),
      ...s.events.filter(e => e.kind !== 'rate').map(e => [s.name, eventName[e.kind], e.date, e.label ?? '', plain(e.amountSen)]),
      ...(s.basis === 'unknown' ? [] : [[s.name, `Total for ${year}`, '', '', plain(s.sen)]]),
    ]),
  ]
}

const kindName = { receipt: 'Receipt', income: 'Income', tax: 'Tax payment', other: 'Other', transfer: 'Money received' } as const

function fileNameOf(item: DocumentItem, sha256: string, extension: string): string {
  const label = (item.vendor ?? item.fileName.replace(/\.[^.]+$/, '')).normalize('NFC').replace(/[^\p{L}\p{M}\p{N} ]+/gu, ' ')
    .replace(/\s+/g, ' ').trim().slice(0, 60) || 'Document'
  // The end of the hash keeps two receipts from one shop on one day apart.
  return `originals/${item.documentDate ?? item.receivedOn} ${label} ${sha256.slice(0, 8)}.${extension}`
}

const used = (list: ReliefResult[], joint: boolean, depth = 0): SummaryLine[] => list.filter(r => r.allowedSen > 0).flatMap(r => [
  // On a joint return the spouse relief is given to a spouse who has income.
  { kind: 'row' as const, text: `${'    '.repeat(depth)}${joint && r.code === 'SPOUSE' ? 'Spouse' : r.name}`, value: ringgit(r.allowedSen) },
  ...used(r.children, joint, depth + 1),
])

interface Figures {
  assessment: Assessment
  sources: { name: string, sen: number }[]
  /** Null for an estimate. */
  filedOn: string | null
  /** Whose return it was, when filed together. */
  jointUnder: string | null
  /** Names of the rules the owner had changed. */
  changedRules: string[]
}

/** What the latest filing says. A joint return covers both spouses, so either of them gets the whole of it. */
async function figuresFor(db: Db, view: YearView): Promise<Figures> {
  const [own] = await db.select().from(filings).where(and(eq(filings.personId, view.person.id), eq(filings.year, view.year)))
    .orderBy(desc(filings.version)).limit(1)
  if (!own) {
    return { assessment: view.confirmed, sources: view.sources, filedOn: null, jointUnder: null, changedRules: await changedRuleNames(db, view.year) }
  }
  const { filedOn, snapshot } = own
  const changedRules = snapshot.changedRules ?? []
  if (snapshot.type === 'separate') {
    return { assessment: found(snapshot.assessment ?? undefined, 'filing'), sources: snapshot.sources, filedOn, jointUnder: null, changedRules }
  }
  const otherType: FiledSnapshot['type'] = snapshot.type === 'joint' ? 'jointWithSpouse' : 'joint'
  // Both halves are saved together, with one filing date.
  const others = await db.select().from(filings)
    .where(and(ne(filings.personId, view.person.id), eq(filings.year, view.year), eq(filings.filedOn, filedOn)))
    .orderBy(desc(filings.version))
  const other = found(others.find(f => f.personId === view.person.spouseId && f.snapshot.type === otherType), 'filing')
  const [main, second] = snapshot.type === 'joint' ? [own, other] : [other, own]
  const names = new Map((await listPeople(db)).map(p => [p.id, p.name]))
  return {
    assessment: found(main.snapshot.assessment ?? undefined, 'filing'),
    sources: [main, second].flatMap(f => f.snapshot.sources.map(s => ({ name: `${s.name} (${names.get(f.personId) ?? ''})`, sen: s.sen }))),
    filedOn,
    jointUnder: names.get(main.personId) ?? null,
    changedRules,
  }
}

function summary(view: YearView, { assessment: a, sources, filedOn, jointUnder, changedRules }: Figures): SummaryLine[] {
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
    ...(jointUnder ? [{ kind: 'note' as const, text: `Filed together on ${jointUnder}’s return. The figures below are for both of you.` }] : []),
    ...(changedRules.length ? [{ kind: 'note' as const, text: `Worked out with rules you changed: ${changedRules.join(', ')}.` }] : []),
    { kind: 'note', text: 'All amounts are in ringgit.' },
    { kind: 'heading', text: 'Income' },
    ...sources.map(s => row(s.name, s.sen)), ...(a.lossSen ? [row('Income before losses', a.incomeSen), row('Business loss this year', -a.lossSen)] : []),
    // Years filed before losses were counted have none stored.
    ...(a.donations.allowedSen ? [row('Approved donations', -a.donations.allowedSen)] : []),
    row('Total income', a.incomeSen - (a.lossSen ?? 0) - a.donations.allowedSen, 'total'),
    { kind: 'heading', text: 'Reliefs' },
    ...used(a.reliefs, jointUnder !== null), row('Total reliefs', a.reliefSen, 'total'),
    ...(left.length ? [{ kind: 'heading' as const, text: 'Recorded but not counted' }, ...left.map(c => row(c.name, c.amountSen))] : []),
    { kind: 'heading', text: 'Tax' },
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
  const claimName = new Map(view.claims.map(c => [c.id, c.name]))

  const index = [
    ['File', 'Type', 'From', 'Date', 'Total (RM)', 'Used for', 'Added on', 'E-invoice'],
    ...items.map(i => [
      names.get(i.id) ?? '', i.kind ? kindName[i.kind] : '', i.vendor ?? '', i.documentDate ?? '',
      i.totalSen === null ? '' : plain(i.totalSen),
      [...i.claims.map(c => claimName.get(c.id) ?? c.code), ...i.sources.map(s => s.name)].join('; '), i.receivedOn, i.invoiceUrl ?? '',
    ]),
  ]
  const sums = items.map(i => `${hashes.get(i.id)}  ${names.get(i.id)}\n`).join('')
  const pdf = summaryPdf(`${view.person.name} ${year}`, summary(view, await figuresFor(db, view)))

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
  addText('index.csv', csv(index))
  addText('income.csv', csv(incomeRows(view)))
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
