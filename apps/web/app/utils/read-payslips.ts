import type { DocumentItem } from '~~/server/services/documents'
import type { ReadResult } from '~~/server/services/reading'

/** The income documents whose pay figures were never read: what one press of "Read N payslips" sends. A damaged file cannot be read. */
export const payslipsToRead = (items: readonly Pick<DocumentItem, 'id' | 'kind' | 'pay' | 'damaged' | 'binnedAt'>[], skip: ReadonlySet<string>): string[] =>
  items.filter(d => d.kind === 'income' && !d.pay && !d.damaged && !d.binnedAt && !skip.has(d.id)).map(d => d.id)

export type ReadOutcome = 'read' | 'empty' | 'locked' | 'failed'

/** A reading that came back: it only counts when it found pay figures to keep. */
export const outcomeOf = ({ pay }: Pick<ReadResult, 'pay'>): ReadOutcome =>
  pay && [pay.totalSen, pay.pcbSen, pay.epfSen, pay.socsoSen].some(sen => sen !== null) ? 'read' : 'empty'

/** A reading that was refused. The server answers 423 for a file that needs a password. */
export const failureOf = (status: number | undefined): ReadOutcome => status === 423 ? 'locked' : 'failed'

/** This many failures one after another mean the service is not answering, so the rest are not sent. */
export const GIVE_UP_AFTER = 3

export interface ReadTally {
  read: number
  empty: number
  locked: number
  failed: number
  /** Read, and found to be for another year. */
  moved: number
  /** Not sent, because it was stopped. */
  left: number
}
export const noneRead = (): ReadTally => ({ read: 0, empty: 0, locked: 0, failed: 0, moved: 0, left: 0 })

export const tally = (so: ReadTally, outcome: ReadOutcome, moved: boolean): ReadTally => ({ ...so, [outcome]: so[outcome] + 1, moved: so.moved + (moved ? 1 : 0) })

/** How it went, with what to do about each one that was not read. */
export function readSummary({ read, empty, locked, failed, moved, left }: ReadTally): string {
  const one = (n: number, single: string, several: string): string[] => n ? [`${n} ${n === 1 ? single : several}`] : []
  return [
    read ? `${read} read.` : 'None read.',
    ...(moved === 1 && read === 1 ? ['It was for another year and is in its records now.'] : one(moved, 'was for another year and is in its records now.', 'were for another year and are in its records now.')),
    ...one(locked, 'needs its password: open it to type it.', 'need their passwords: open each one to type it.'),
    ...one(empty, 'had no pay figures on it.', 'had no pay figures on them.'),
    ...one(failed, 'could not be read: press the button to try again.', 'could not be read: press the button to try again.'),
    ...(left ? [`Stopped with ${left} left.`] : []),
  ].join(' ')
}
