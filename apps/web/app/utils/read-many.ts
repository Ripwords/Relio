import type { DocumentItem } from '~~/server/services/documents'
import type { ReadResult } from '~~/server/services/reading'
import { retryHelps } from '../../shared/read-problems'
import { plural } from './format'

/** What one press reads: the payslips with no figures yet, or the documents nobody has sorted. */
export type ReadJob = 'payslips' | 'documents'

/** A payslip read before basic salary and the employer's number were kept. Reading it again fills them in. */
const readInPart = (pay: DocumentItem['pay']): boolean => pay?.form === 'payslip' && !pay.detailsRead

/**
 * The income documents whose pay figures were never read, and the payslips read only in part: what one press of "Read N payslips" sends.
 * A damaged file cannot be read, and neither can one whose last reading failed in a way that sending it again does not change:
 * a locked file, a scan when the service reads text only, or a document with no pay on it. Those are listed with what to do instead.
 * @param readsPhotos Whether the AI service in use can read pictures.
 */
export const payslipsToRead = (items: readonly Pick<DocumentItem, 'id' | 'kind' | 'pay' | 'damaged' | 'binnedAt' | 'reading'>[], skip: ReadonlySet<string>, readsPhotos = true): string[] =>
  items.filter(d => d.kind === 'income' && (!d.pay || readInPart(d.pay)) && retryHelps(d.reading, readsPhotos) && !d.damaged && !d.binnedAt && !skip.has(d.id)).map(d => d.id)

/**
 * The income documents a reading failed on, each of which the page lists with why and what to do: one with no pay figures,
 * or one whose pay was found without the gross pay or the month it is counted by. One the person left as it is, is not listed.
 */
export const payslipProblems = <D extends Pick<DocumentItem, 'kind' | 'pay' | 'damaged' | 'binnedAt' | 'reading'>>(items: readonly D[]): (D & { reading: NonNullable<D['reading']> })[] =>
  items.flatMap(d => d.kind === 'income' && d.reading && d.reading.problem !== 'left' && (!d.pay || d.reading.problem === 'missing') && !d.pay?.typed && !d.damaged && !d.binnedAt
    ? [{ ...d, reading: d.reading }] : [])

/** How many of those were read before, so the button can say why it asks again. */
export const readBefore = (items: readonly Pick<DocumentItem, 'id' | 'pay'>[], ids: readonly string[]): number =>
  items.filter(d => ids.includes(d.id) && readInPart(d.pay)).length

/** The documents nobody has said anything about: what one press of "Read N documents for me" sends. A damaged file cannot be read, and what the tax office sent sorts itself. */
export const documentsToSort = (items: readonly Pick<DocumentItem, 'id' | 'role' | 'binnedAt' | 'reading'>[], skip: ReadonlySet<string>, readsPhotos = true): string[] =>
  items.filter(d => d.role === 'unsorted' && retryHelps(d.reading, readsPhotos) && !d.binnedAt && !skip.has(d.id)).map(d => d.id)

/** One document is opened and read there. The button is for when that would be done over and over. */
export const SORT_AT_LEAST = 2

export type ReadOutcome = 'read' | 'empty' | 'locked' | 'failed'

/** A reading that came back: it only counts when it found pay figures to keep. */
export const outcomeOf = ({ pay }: Pick<ReadResult, 'pay'>): ReadOutcome =>
  pay && [pay.totalSen, pay.pcbSen, pay.epfSen, pay.socsoSen].some(sen => sen !== null) ? 'read' : 'empty'

/** A reading that was refused. The server answers 423 for a file that needs a password. */
export const failureOf = (status: number | undefined): ReadOutcome => status === 423 ? 'locked' : 'failed'

/** This many failures one after another mean the service is not answering, so the rest are not sent. */
export const GIVE_UP_AFTER = 3

/**
 * Whether the next document goes to the AI service. Nothing more is sent once the person pressed Stop, once they left the page
 * that showed the progress and the Stop button, or once the service has stopped answering.
 */
export const sendsNext = ({ stopped, left, failures }: { stopped: boolean, left: boolean, failures: number }): boolean =>
  !stopped && !left && failures < GIVE_UP_AFTER

export interface ReadTally {
  read: number
  empty: number
  locked: number
  failed: number
  /** Read, and found to be for another year. */
  moved: number
  /** Not sent, because it was stopped. */
  left: number
  /** Claims the readings suggested, which wait to be confirmed. */
  claims: number
  /** Read, and found to be payslips or other proof of income. */
  payslips: number
  /** Read as receipts that no relief was found for. */
  unclaimed: number
}
export const noneRead = (): ReadTally => ({ read: 0, empty: 0, locked: 0, failed: 0, moved: 0, left: 0, claims: 0, payslips: 0, unclaimed: 0 })

/** What a document that nobody had sorted turned out to be. */
export interface Sorted { claims: number, payslip: boolean, unclaimed: boolean }
export const sortedAs = ({ kind, claimIds }: Pick<ReadResult, 'kind' | 'claimIds'>): Sorted =>
  ({ claims: claimIds.length, payslip: kind === 'income', unclaimed: kind === 'receipt' && !claimIds.length })

export const tally = (so: ReadTally, outcome: ReadOutcome, moved: boolean, sorted?: Sorted): ReadTally => ({
  ...so, [outcome]: so[outcome] + 1, moved: so.moved + (moved ? 1 : 0),
  claims: so.claims + (sorted?.claims ?? 0), payslips: so.payslips + (sorted?.payslip ? 1 : 0), unclaimed: so.unclaimed + (sorted?.unclaimed ? 1 : 0),
})

/** How it went, with what to do about each one that was not read. */
export function readSummary({ read, empty, locked, failed, moved, left, claims, payslips, unclaimed }: ReadTally, job: ReadJob = 'payslips'): string {
  const one = (n: number, single: string, several: string): string[] => n ? [`${n} ${n === 1 ? single : several}`] : []
  // Sorting says what each turned out to be, since that is what the person does next.
  const became = job === 'documents'
    ? [...(claims ? [`${plural(claims, 'claim')} to confirm`] : []), ...(payslips ? [plural(payslips, 'payslip')] : []), ...(unclaimed ? [`${plural(unclaimed, 'receipt')} with no relief found`] : [])]
    : []
  return [
    read ? `${read} read${became.length ? `: ${became.join(', ')}` : ''}.` : 'None read.',
    ...(moved === 1 && read === 1 ? ['It was for another year and is in its records now.'] : one(moved, 'was for another year and is in its records now.', 'were for another year and are in its records now.')),
    ...one(locked, 'needs its password: open it to type it.', 'need their passwords: open each one to type it.'),
    ...one(empty, 'had no pay figures on it.', 'had no pay figures on them.'),
    ...one(failed, 'could not be read: press the button to try again.', 'could not be read: press the button to try again.'),
    ...(left ? [`Stopped with ${left} left.`] : []),
  ].join(' ')
}
