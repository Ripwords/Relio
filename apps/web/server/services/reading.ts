import { rulesFor, type Insured, type PremiumKind } from '@relio/tax-rules'
import { and, desc, eq, isNotNull, isNull } from 'drizzle-orm'
import type { Db } from '../../db/client'
import { documentLinks, documentPay, documents, filePasswordUses, people, transfers, type PayForm } from '../../db/schema'
import type { AskModel, ModelAnswer } from '../lib/ask-model'
import { creditIn, maskAccounts, type CreditRead } from '../lib/credit-text'
import { photoForReader } from '../lib/photo'
import { pdfLock } from '../lib/pdf-text'
import { TAX_OFFICE, issuerKey } from '../../shared/issuer'
import type { ReadProblem } from '../../shared/read-problems'
import { BY_PREMIUM } from '../../shared/repeat-bills'
import { issuedToSomeoneElse } from '../../shared/statements'
import { readFile, type FileContents } from '../lib/read-file'
import { invoiceUrlIn, realDate, receiptDetails, senFrom } from '../lib/receipt-text'
import { addClaim } from './claims'
import { found, refuse, yearOf, type Tx } from './common'
import { lockDocument, openDocument, saveDocument, updateDocument, type NewDocument, type SavedDocument, type Vault } from './documents'
import { passwordOpened, passwordsFor, rememberPassword } from './file-passwords'
import { clearReading, failureLog, failureOf, noteReading, shortfallOf } from './read-outcome'
import { keepPremiums, settleStatements, statementsOf, type ReadPremium } from './statements'
import { claimChoices } from './year'

type Row = typeof documents.$inferSelect
const rowOf = async (db: Db, id: string) => found((await db.select().from(documents).where(eq(documents.id, id)))[0], 'document')

/** The document, and the password that opens it when it has one that is known. */
async function openForReading(db: Db, vault: Vault, id: string) {
  const { bytes, mime } = await openDocument(db, vault, id)
  const { personId, year } = await rowOf(db, id)
  const lock = mime === 'application/pdf' ? await pdfLock(bytes, await passwordsFor(db, vault.key, personId)) : 'open'
  if (typeof lock === 'object') await passwordOpened(db, vault.key, personId, lock.password, id)
  return { bytes, mime, year, locked: lock === 'locked', ...(typeof lock === 'object' ? { password: lock.password } : {}) }
}

/** The year a document is for: the one its pay is for, or else the one it is dated. It stays put once a person chose a year or a claim uses it. */
async function yearFor(db: Tx, row: Row, says: { documentDate: string | null, payYear?: number | null }, today: string): Promise<number> {
  const year = says.payYear ?? (says.documentDate === null ? row.year : yearOf(says.documentDate))
  if (year === row.year || row.typedFields.includes('year') || row.binnedAt || year > yearOf(today) || !rulesFor(year)) return row.year
  const claimed = await db.select({ id: documentLinks.id }).from(documentLinks).where(and(eq(documentLinks.documentId, row.id), isNotNull(documentLinks.claimId))).limit(1)
  return claimed.length ? row.year : year
}

export const WRONG_PASSWORD = 'That password does not open this file.'

/** Remembers the password that opens a document, then reads what this server can read by itself. Returns the year it is filed under now. */
export async function unlockDocument(db: Db, vault: Vault, id: string, password: string, today: string): Promise<number> {
  const { bytes } = await openDocument(db, vault, id)
  const lock = await pdfLock(bytes, [password])
  if (lock === 'locked') throw refuse(WRONG_PASSWORD)
  const { personId } = await rowOf(db, id)
  if (lock !== 'open') await rememberPassword(db, vault.key, personId, password)
  await readDocument(db, vault, id, today)
  if (lock !== 'open') await readWhatOpens(db, vault, personId, password, today)
  return (await rowOf(db, id)).year
}

/** A locked file is looked at this many at a time, newest first, when a password is learnt. */
const MOST_RETRIED = 200

/**
 * Tries a password that was just learnt on the person's other files that nothing has been read from, and reads the ones it opens.
 * A file kept while its password was unknown would otherwise stay unread until someone thought to open it. Returns how many it opened.
 */
export async function readWhatOpens(db: Db, vault: Vault, personId: string, password: string, today: string): Promise<number> {
  const waiting = await db.select({ id: documents.id }).from(documents).leftJoin(filePasswordUses, eq(filePasswordUses.documentId, documents.id))
    .where(and(eq(documents.personId, personId), eq(documents.mime, 'application/pdf'), isNull(documents.readText), isNull(documents.binnedAt), isNull(documents.damagedAt), isNull(filePasswordUses.documentId)))
    .orderBy(desc(documents.receivedAt)).limit(MOST_RETRIED)
  let opened = 0
  for (const { id } of waiting) {
    try {
      const { bytes } = await openDocument(db, vault, id)
      if (typeof await pdfLock(bytes, [password]) !== 'object') continue
      await readDocument(db, vault, id, today)
      opened++
    }
    catch (error) { console.warn(failureLog(id, failureOf(error))) }
  }
  return opened
}

/** Reads what it can on this server. Nothing leaves it, and a file that cannot be read is still kept. */
export async function readDocument(db: Db, vault: Vault, id: string, today: string): Promise<void> {
  const { bytes, mime, locked, password } = await openForReading(db, vault, id)
  if (locked) {
    const failure = { problem: 'locked' as const, detail: null, stage: 'lock', cause: 'PasswordException' }
    await noteReading(db, id, failure)
    console.warn(failureLog(id, failure))
    return
  }
  // A password saved since the last try opens it now.
  await clearReading(db, id, 'locked')
  let contents: FileContents
  try { contents = await readFile(bytes, mime, password) }
  catch (error) {
    // The error's name only: its message can carry text from the document.
    console.warn(failureLog(id, { problem: null, detail: null, stage: 'text', cause: error instanceof Error ? error.name : 'unknown' }))
    return
  }
  const details = receiptDetails(contents.text, today)
  const text = contents.text.trim()
  const credit = creditIn(text, today)
  await db.transaction(async (tx) => {
    const row = await lockDocument(tx, id)
    // Money received, unless the person already said it is something else.
    if (credit && (row.kind === null || row.kind === 'transfer')) return keepCredit(tx, vault, row, credit, today, text)
    const documentDate = row.documentDate ?? details.documentDate
    await updateDocument(tx, vault, id, {
      year: await yearFor(tx, row, { documentDate }, today),
      totalSen: row.totalSen ?? details.totalSen,
      documentDate,
      invoiceUrl: row.invoiceUrl ?? invoiceUrlIn(contents.codes),
      ...(text ? { readText: text } : {}),
    })
  })
}

/**
 * Files a document as money received, with what its notice says: who paid, how much and when become the document's own details,
 * which the person can correct, and anything they typed stays. The text is kept with every account number cut to its last four digits.
 * Nothing is counted: it waits for the person to say what the money is.
 */
async function keepCredit(tx: Tx, vault: Vault, row: Row, credit: CreditRead, today: string, text?: string): Promise<void> {
  const kept = <F extends 'vendor' | 'documentDate' | 'totalSen'>(field: F, read: Row[F]): Row[F] => row.typedFields.includes(field) ? row[field] ?? read : read ?? row[field]
  const documentDate = kept('documentDate', credit.creditedOn)
  await updateDocument(tx, vault, row.id, {
    kind: 'transfer', vendor: kept('vendor', credit.payer), totalSen: kept('totalSen', credit.amountSen), documentDate,
    year: await yearFor(tx, row, { documentDate }, today),
    ...(text ? { readText: maskAccounts(text) } : {}),
  })
  const read = { reference: credit.reference, accountLast4: credit.accountLast4 }
  // A later reading that finds less leaves what the last one found.
  const set = Object.fromEntries(Object.entries(read).filter(([, value]) => value !== null))
  await tx.insert(transfers).values({ documentId: row.id, ...read }).onConflictDoUpdate({ target: transfers.documentId, set: { documentId: row.id, ...set } })
}

/**
 * Files a document kept from an email that was sorted as money received, when reading the file itself did not say so: an email with
 * no file, or a file with nothing to read. What the email said fills only what is still empty.
 */
export async function fileAsCredit(db: Db, vault: Vault, id: string, credit: CreditRead, today: string): Promise<void> {
  await db.transaction(async (tx) => {
    const row = await lockDocument(tx, id)
    if (row.kind !== null && row.kind !== 'transfer') return
    await keepCredit(tx, vault, row, { ...credit, payer: row.vendor ?? credit.payer, amountSen: row.totalSen ?? credit.amountSen, creditedOn: row.documentDate ?? credit.creditedOn }, today)
  })
}

/** Whether a document is money received with nothing left for a reading to find. An AI service has nothing to add to it, so it is not sent one. */
export async function isReadCredit(db: Db, id: string): Promise<boolean> {
  const row = await rowOf(db, id)
  return row.kind === 'transfer' && !!row.totalSen && row.documentDate !== null && row.vendor !== null
}

/** Every way of adding a document ends here: keep it, then read what this server can read by itself. */
export async function addDocument(db: Db, vault: Vault, input: NewDocument, today: string): Promise<SavedDocument> {
  const saved = await saveDocument(db, vault, input)
  if (saved.duplicate) return saved
  await readDocument(db, vault, saved.id, today)
  return { ...saved, year: (await rowOf(db, saved.id)).year }
}

export interface ReadResult {
  /** The year it is filed under now, which reading it can change. */
  year: number
  /** What it is filed as now: what the person chose, or else what the reading made of it. */
  kind: NonNullable<Row['kind']>
  /** The first relief filed. For anything but insurance, also the relief it fits when nothing could be filed. */
  code: string | null
  /** The suggested claims this reading made. */
  claimIds: string[]
  unfiled: { label: string, amountSen: number | null, reason: string, ask: string | null }[]
  premiums: { label: string, kind: PremiumKind, insured: Insured | null, amountSen: number }[]
  pay: {
    employer: string | null, form: PayForm, year: number | null
    /** The month the pay is for, as YYYY-MM. Null for a yearly statement. */
    period: string | null
    totalSen: number | null, pcbSen: number | null, epfSen: number | null, socsoSen: number | null
    /** Basic salary for the month, when the payslip prints one. */
    basicSen: number | null
    /** The employer's income tax number and EPF number as printed, letters and digits only. */
    employerTaxNo: string | null
    employerEpfNo: string | null
  } | null
  /** What an income document still lacks after this reading, which the page says with what to do about it. Null when nothing is. */
  shortfall: { problem: ReadProblem, detail: string | null } | null
}

/** A model may not pick the reliefs filed premium by premium for a whole document. */
const reliefsFor = async (db: Tx, year: number) => (await claimChoices(db, year)).filter(r => !BY_PREMIUM.includes(r.code))

const printedSen = (amount: string | null): number | null => amount === null ? null : senFrom(amount.replace(/^\s*(?:RM|MYR)/i, ''))

/** A number an employer is known by, letters and digits only, so that spacing and dashes do not make two of one. Null for anything too short or long to be one. */
function employerNo(printed: string | null): string | null {
  const text = (printed ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '')
  return text.length >= 5 && text.length <= 20 && /\d/.test(text) ? text : null
}

function payIn({ pay, currency }: ModelAnswer): ReadResult['pay'] {
  if (!pay) return null
  const sen = (amount: string | null): number | null => currency === null || currency === 'MYR' ? printedSen(amount) : null
  const read = {
    employer: pay.employer?.trim().slice(0, 120) || null,
    period: pay.form !== 'EA' && /^20\d{2}-(?:0[1-9]|1[0-2])$/.test(pay.period ?? '') ? pay.period : null,
    year: /^20\d{2}$/.test(pay.year ?? '') ? Number(pay.year) : null,
    totalSen: sen(pay.gross), pcbSen: sen(pay.pcb), epfSen: sen(pay.epf), socsoSen: sen(pay.socso),
    // Only a payslip has a basic salary for its month. One of zero is one that was not read.
    basicSen: pay.form === 'payslip' ? sen(pay.basic) || null : null,
    employerTaxNo: employerNo(pay.employerTaxNo), employerEpfNo: employerNo(pay.employerEpfNo),
  }
  return Object.values(read).some(v => v !== null) ? { ...read, form: pay.form } : null
}

/** What an answer says about the document itself. Anything that cannot be true is left out. */
function detailsIn(answer: ModelAnswer, today: string) {
  const [, year, month, day] = /^(\d{4})-(\d{2})-(\d{2})$/.exec(answer.date ?? '') ?? []
  const date = year ? realDate(Number(year), Number(month), Number(day)) : null
  return {
    vendor: answer.vendor?.trim().slice(0, 120) || null,
    documentDate: date && date <= today ? date : null,
    totalSen: answer.currency === 'MYR' && answer.total ? senFrom(answer.total) || null : null,
  }
}

/** What a person typed stays. Otherwise the newest reading wins. */
const pick = <F extends 'vendor' | 'documentDate' | 'totalSen'>(row: Row, field: F, read: Pick<Row, F>): Row[F] =>
  row.typedFields.includes(field) ? row[field] ?? read[field] : read[field] ?? row[field]

/** A payslip that names no month is for the month it is dated, unless that is in another year than its pay. */
function periodOf(pay: NonNullable<ReadResult['pay']>, documentDate: string | null): string | null {
  if (pay.period || pay.form !== 'payslip' || documentDate === null) return pay.period
  return pay.year === null || pay.year === yearOf(documentDate) ? documentDate.slice(0, 7) : null
}

/** Keeps the pay figures of an income document as they were last read. A reading that finds none leaves the last ones alone. */
async function keepPay(tx: Tx, row: Row, kind: Row['kind'], pay: ReadResult['pay']): Promise<void> {
  if (kind !== 'income') {
    await tx.delete(documentPay).where(eq(documentPay.documentId, row.id))
    return
  }
  if (!pay) return
  const { employer, form, period, totalSen: grossSen, pcbSen, epfSen, socsoSen, basicSen, employerTaxNo, employerEpfNo } = pay
  if ([grossSen, pcbSen, epfSen, socsoSen].every(sen => sen === null)) return
  // What the person typed, because a reading failed, is not replaced by another reading.
  const [last] = await tx.select({ typed: documentPay.typed }).from(documentPay).where(eq(documentPay.documentId, row.id))
  if (last?.typed) return
  const figures = { form, period, year: pay.year ?? (period ? Number(period.slice(0, 4)) : row.year), employer, grossSen, pcbSen, epfSen, socsoSen, basicSen, employerTaxNo, employerEpfNo }
  const read = { ...figures, detailsRead: true, readAt: new Date() }
  await tx.insert(documentPay).values({ documentId: row.id, ...read }).onConflictDoUpdate({ target: documentPay.documentId, set: read })
}

const yearIn = (db: Tx, row: Row, answer: ModelAnswer, today: string): Promise<number> => yearFor(db, row, {
  documentDate: pick(row, 'documentDate', detailsIn(answer, today)),
  payYear: (row.kind ?? answer.kind) === 'income' ? payIn(answer)?.year ?? null : null,
}, today)

/**
 * Sends one document to the provider, because the person asked. A relief it finds waits as a suggestion until it is confirmed.
 * How it ended is kept with the document, and a failure is one line in the server's log, so neither is ever a mystery.
 */
export async function readWithProvider(db: Db, vault: Vault, id: string, ask: AskModel, today: string): Promise<ReadResult> {
  let result: ReadResult
  try { result = await sendToProvider(db, vault, id, ask, today) }
  catch (error) {
    const failure = failureOf(error)
    console.warn(failureLog(id, failure))
    // The document may be gone by now, which is its own answer.
    await noteReading(db, id, failure).catch(() => {})
    throw error
  }
  // Figures the person typed stand in for what a reading did not find.
  const [typed] = result.shortfall ? await db.select({ id: documentPay.documentId }).from(documentPay).where(and(eq(documentPay.documentId, id), eq(documentPay.typed, true))) : []
  if (typed) result = { ...result, shortfall: null }
  await noteReading(db, id, result.shortfall)
  if (result.shortfall) console.warn(failureLog(id, { ...result.shortfall, stage: 'answer', cause: result.shortfall.problem === 'notPayslip' ? 'no pay in the answer' : 'pay without gross or month' }))
  return result
}

async function sendToProvider(db: Db, vault: Vault, id: string, ask: AskModel, today: string): Promise<ReadResult> {
  const { bytes, mime, year, locked, password } = await openForReading(db, vault, id)
  // The page asks for the password when it sees this status.
  if (locked) throw refuse('This file is locked. Type its password first.', 423)
  const file = mime === 'application/pdf' ? { bytes, mime, ...(password === undefined ? {} : { password }) } : { bytes: await photoForReader(bytes, mime), mime: 'image/jpeg' as const }
  const askFor = async (about: number): Promise<ModelAnswer> => ask({ ...file, year: about, reliefs: await reliefsFor(db, about) })
  let askedYear = year
  let answer = await askFor(askedYear)
  // Reliefs and premiums were read for the wrong year when the document turns out to be from another one. Pay is the same either way.
  const now = await rowOf(db, id)
  const own = await yearIn(db, now, answer, today)
  if (own !== askedYear && (now.kind ?? answer.kind) !== 'income') {
    askedYear = own
    answer = await askFor(askedYear)
  }
  const read = detailsIn(answer, today)
  return db.transaction(async (tx) => {
    // The person may have changed the document while it was being read.
    const before = await lockDocument(tx, id)
    const row = { ...before, year: await yearIn(tx, before, answer, today) }
    const documentDate = pick(row, 'documentDate', read)
    const totalSen = pick(row, 'totalSen', read)
    const insurance = answer.premiums.length > 0
    const vendor = pick(row, 'vendor', read)
    const readAs = insurance && answer.kind === 'other' ? 'receipt' : answer.kind
    // What the tax office sends is proof of tax paid, never something bought. Only the person can say it is a receipt.
    const kind = row.kind ?? (readAs === 'receipt' && issuerKey(vendor) === TAX_OFFICE ? 'tax' : readAs)
    if (kind === 'transfer') {
      // Who issued a bank's notice is the bank. The payer is who the money came from, and what this server read by itself stays.
      const last4 = answer.credit?.accountLast4?.replace(/\D/g, '').slice(-4) ?? ''
      const credit = { payer: answer.credit?.payer?.trim().slice(0, 120) || null, amountSen: read.totalSen, creditedOn: read.documentDate, reference: answer.credit?.reference?.trim().slice(0, 120) || null, accountLast4: last4.length === 4 ? last4 : null }
      await keepCredit(tx, vault, before, { ...credit, payer: before.vendor ?? credit.payer, amountSen: before.totalSen ?? credit.amountSen, creditedOn: before.documentDate ?? credit.creditedOn }, today)
      return { year: (await lockDocument(tx, id)).year, kind, code: null, claimIds: [], unfiled: [], premiums: [], pay: null, shortfall: null }
    }
    // The number that tells this paper from another like it. A later reading that finds none leaves what the last one found. A premium with no policy number of its own goes by it.
    const reference = kind === 'receipt' ? answer.reference?.trim().slice(0, 120) || null : null
    await updateDocument(tx, vault, id, { year: row.year, vendor, documentDate, totalSen, kind, ...(reference ? { reference } : {}) })

    const pay = payIn(answer)
    const kept = pay && { ...pay, period: periodOf(pay, documentDate) }
    const result: ReadResult = { year: row.year, kind, code: null, claimIds: [], unfiled: [], premiums: [], pay: kept, shortfall: shortfallOf({ kind, pay: kept }) }
    await keepPay(tx, row, kind, result.pay)
    const dated = documentDate === null ? row.year : yearOf(documentDate)
    const used = await tx.select({ id: documentLinks.id }).from(documentLinks).where(eq(documentLinks.documentId, id))
    const suggest = async (code: string, amountSen: number, note: string | null): Promise<void> => {
      const claim = await addClaim(tx, { personId: row.personId, year: row.year, code, amountSen, claimant: null, note, status: 'suggested', documentIds: [id] })
      result.claimIds.push(claim.id)
    }

    if (!insurance) {
      result.code = kind === 'receipt' ? (await reliefsFor(tx, row.year)).find(r => r.code === answer.reliefCode)?.code ?? null : null
      if (result.code && totalSen && dated === row.year && !used.length && !row.binnedAt) await suggest(result.code, totalSen, null)
      return result
    }

    const lines = answer.premiums.flatMap((premium): ReadPremium[] => {
      const amountSen = answer.currency === 'MYR' ? printedSen(premium.amount) : null
      if (amountSen === 0) return []
      const { kind: buys, insured } = premium
      return [{ label: premium.label.trim().slice(0, 120) || 'Premium', policyNo: premium.policyNo?.trim().slice(0, 60) || reference?.slice(0, 60) || null, coverageType: premium.coverageType?.trim().slice(0, 60) || null, kind: buys, insured, amountSen }]
    })
    result.premiums = lines.flatMap(({ label, kind: buys, insured, amountSen }) => amountSen === null ? [] : [{ label, kind: buys, insured, amountSen }])
    // Nothing is kept of a reading that cannot be relied on: it says why, and the next reading starts clean.
    const unusable = row.binnedAt ? 'This document is in the bin.' : row.year !== askedYear ? 'The tax year was changed during the reading. Read it again.' : null
    if (unusable) {
      result.unfiled = lines.map(({ label, amountSen }) => ({ label, amountSen, reason: amountSen === null ? 'Its amount in ringgit could not be read.' : unusable, ask: null }))
      return result
    }
    // The lines are kept as printed, and the rules decide each one: what counts becomes a suggested claim, and the rest says why not.
    const [person] = await tx.select({ name: people.name }).from(people).where(eq(people.id, row.personId))
    await keepPremiums(tx, id, lines, issuedToSomeoneElse(answer.addressee, person?.name ?? ''))
    const made = await settleStatements(tx, row.personId, { documentIds: [id] })
    result.claimIds = made.map(c => c.id)
    result.code = made[0]?.code ?? null
    const [statement] = await statementsOf(tx, row.personId, { documentIds: [id] })
    result.unfiled = (statement?.lines ?? []).flatMap(l => l.state === 'notCounted' ? [{ label: l.label, amountSen: l.amountSen, reason: l.reason ?? '', ask: l.ask }] : [])
    return result
  })
}
