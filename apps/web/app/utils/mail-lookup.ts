import type { Hit, Looked } from '~~/server/services/mail-search'
import { monthName } from '~~/shared/months'
import { plural } from './format'

/** "May and September 2026", for months of one year, and each with its year otherwise. */
export function monthsLine(periods: readonly string[]): string {
  const years = new Set(periods.map(p => p.slice(0, 4)))
  const names = periods.map(p => years.size > 1 ? `${monthName(Number(p.slice(5)))} ${p.slice(0, 4)}` : monthName(Number(p.slice(5))))
  const said = names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0] ?? ''
  return years.size > 1 ? said : `${said} ${[...years][0] ?? ''}`.trim()
}

/** One press for one month or for all of them. */
export const lookLabel = (months: number): string => months > 1 ? `Look for all ${months} in my email` : 'Look in my email'

/** Where the search looked, so that "nothing found" says how far that goes. */
export const lookedLine = ({ folders, mailboxes }: Pick<Looked, 'folders' | 'mailboxes'>): string =>
  `${plural(folders, 'folder')} in ${plural(mailboxes, 'mailbox', 'mailboxes')}`

export const hitKey = ({ ref }: Pick<Hit, 'ref'>): string => `${ref.mailboxId} ${ref.folder} ${ref.uid}`
/** What can still be kept: everything but what is in Records already. */
export const keepable = (hits: readonly Hit[]): Hit[] => hits.filter(h => h.state !== 'kept')
/** Ticked for the person: only what comes from the job's payslip sender and is named like its payslips. */
export const preTicked = (hits: readonly Hit[]): Set<string> => new Set(keepable(hits).filter(h => h.likely).map(hitKey))
