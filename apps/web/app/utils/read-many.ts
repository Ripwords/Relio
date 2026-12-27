import type { DocumentItem } from '~~/server/services/documents'
import { retryHelps } from '../../shared/read-problems'

export { GIVE_UP_AFTER, noneRead, outcomeOf, sendsNext, sortedAs, tally } from '../../shared/read-many'
export type { ReadJob, ReadOutcome, ReadTally, Sorted } from '../../shared/read-many'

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
