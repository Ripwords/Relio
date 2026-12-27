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

/** Why a pasted link led to no email, one short line for each reason. */
export function missLines({ noId, noMailbox, notFound }: Looked['misses']): string[] {
  const said = (n: number, one: string, many: string): string | null => n === 0 ? null : n === 1 ? one : `${n} ${many}`
  return [
    said(noId, 'That link does not point to one email.', 'of the links do not point to one email.'),
    said(noMailbox, 'No connected mailbox can open that link.', 'of the links are for a mailbox that is not connected.'),
    said(notFound, 'The email in that link was not found in your mailboxes.', 'of the emails in those links were not found in your mailboxes.'),
  ].filter(line => line !== null)
}

export const hitKey = ({ ref }: Pick<Hit, 'ref'>): string => `${ref.mailboxId} ${ref.folder} ${ref.uid}`
/** What can still be kept: everything but what is in Records already. */
export const keepable = (hits: readonly Hit[]): Hit[] => hits.filter(h => h.state !== 'kept')
/** Ticked for the person: only what comes from the job's payslip sender and is named like its payslips. */
export const preTicked = (hits: readonly Hit[]): Set<string> => new Set(keepable(hits).filter(h => h.likely).map(hitKey))
