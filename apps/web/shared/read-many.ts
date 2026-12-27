import type { ReadResult } from '../server/services/reading'

/** What one press reads: the payslips with no figures yet, or the documents nobody has sorted. */
export type ReadJob = 'payslips' | 'documents'

export type ReadOutcome = 'read' | 'empty' | 'locked' | 'failed'

/** A reading that came back: it only counts when it found pay figures to keep. */
export const outcomeOf = ({ pay }: Pick<ReadResult, 'pay'>): ReadOutcome =>
  pay && [pay.totalSen, pay.pcbSen, pay.epfSen, pay.socsoSen].some(sen => sen !== null) ? 'read' : 'empty'

/** This many failures one after another mean the service is not answering, so the rest are not sent. */
export const GIVE_UP_AFTER = 3

/**
 * Whether the next document goes to the AI service. Nothing more is sent once the person pressed Stop, or once the service has stopped answering.
 */
export const sendsNext = ({ stopped, failures }: { stopped: boolean, failures: number }): boolean =>
  !stopped && failures < GIVE_UP_AFTER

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
