import { filedByYear, filedElsewhere } from '../../shared/filed'
import { isActive, type JobView, type KeptAbout, type ReadAbout } from '../../shared/jobs'
import { plural } from './format'

type To = string | { path: string, query?: Record<string, string>, hash?: string }

/** What the activity line says about one long task, and what can be done about it from there. */
export interface JobSays {
  tone: 'busy' | 'ok' | 'warn' | 'bad'
  /** The one line: what is being done and how far it is, or how it went. */
  text: string
  /** A sentence more, for what the line has no room for. */
  detail?: string
  /** Where what it made can be seen. */
  see?: { label: string, to: To }
  /** What solves a failure. */
  fix?: { label: string, to: To } | 'retry'
  undo?: boolean
  stop?: boolean
}

const parts = (...all: (string | false | null | undefined | 0)[]): string => all.filter(Boolean).join(' · ')
const of = (job: Pick<JobView, 'done' | 'total'>): string | null => job.total > 1 ? `${Math.min(job.done, job.total)} of ${job.total}` : null
const needs = (n: number): string => `${n} ${n === 1 ? 'needs' : 'need'} a password`

/** How keeping went, shortest first: what was kept, then each thing that still wants the person. */
function keptSays(about: KeptAbout): Pick<JobSays, 'text' | 'detail' | 'see' | 'tone'> {
  const { kept, gone, already, failed, locked, received, claims, unread, years, elsewhere, thisYear, reason } = about
  const head = kept ? `${kept} kept` : already ? (already === 1 ? 'Already in Records' : `${already} already in Records`) : 'Nothing kept'
  const where = (thisYear === null ? null : filedByYear(years, thisYear)) ?? filedElsewhere(elsewhere)
  return {
    tone: locked || failed || gone || unread ? 'warn' : 'ok',
    text: parts(
      head, locked && needs(locked), claims && `${plural(claims, 'claim')} to confirm`, received && `${plural(received, 'transfer')} to name`,
      unread && `${unread} could not be read`, failed && `${failed} could not be kept`, gone && `${gone} no longer in the mailbox`, kept > 0 && already > 0 && `${already} already in Records`,
    ),
    detail: [where, failed ? reason : null, gone ? 'If you have the file of one that is gone, add it in Records.' : null].filter(Boolean).join(' ') || undefined,
    see: locked || unread ? { label: 'See', to: { path: '/records', query: { show: 'needs' } } }
      : claims ? { label: 'See', to: '/' }
        : received ? { label: 'See', to: { path: '/income', hash: '#received' } }
          : kept || already ? { label: 'See', to: '/records' } : undefined,
  }
}

function readSays(about: ReadAbout): Pick<JobSays, 'text' | 'detail' | 'see' | 'tone'> {
  const { read, empty, locked, failed, moved, left, claims, payslips } = about.tally
  if (about.what === 'one') {
    return { tone: 'ok', text: 'Document read', see: about.documentId ? { label: 'See', to: { path: '/records', query: { document: about.documentId } } } : undefined }
  }
  return {
    tone: about.gaveUp ? 'bad' : locked || failed || empty || left ? 'warn' : 'ok',
    text: parts(
      `${read} of ${about.asked} read`, about.what === 'documents' && claims && `${plural(claims, 'claim')} to confirm`, about.what === 'documents' && payslips && plural(payslips, 'payslip'),
      locked && needs(locked), empty && `${empty} with no pay figures`, failed && `${failed} could not be read`, left && `${left} not sent`,
    ),
    detail: [moved ? `${moved === 1 ? '1 was' : `${moved} were`} for another year and ${moved === 1 ? 'is' : 'are'} in its records now.` : null, about.gaveUp].filter(Boolean).join(' ') || undefined,
    see: { label: 'See', to: { path: '/records', query: { show: about.what === 'payslips' ? 'payslips' : 'needs' } } },
  }
}

const READING: Record<ReadAbout['what'], (n: number) => string> = {
  payslips: n => `Reading ${plural(n, 'payslip')}`,
  documents: n => `Reading ${plural(n, 'document')}`,
  one: () => 'Reading a document',
}

/** What is being done, for a task that is waiting or running. */
function busySays(job: JobView): string {
  const a = job.about
  const wait = job.state === 'queued' && 'waiting its turn'
  switch (a.kind) {
    case 'keep-emails':
    case 'keep-found':
      return job.stage === 'read' ? parts('Reading the kept files', of(job)) : parts(`Keeping ${plural(a.asked, 'email')}`, wait || of(job))
    case 'read-documents': return parts(READING[a.what](a.asked), wait || of(job))
    case 'check-mail': return parts(`Checking ${a.address}`, wait || (job.done > 0 && `${job.done} opened`))
    case 'look-through': return parts(`Looking through your ${a.year} email`, wait || (a.mailboxes > 1 && of(job)), a.found > 0 && `${a.found} found`)
    case 'search-mail': return parts('Looking in your email', wait)
    case 'rule-watch': return 'Checking tax rules'
    case 'rule-draft': return parts(`Reading ${a.title}`, wait)
    case 'backup-connect': return job.stage === 'code' ? 'Enter the Google code in Backup' : 'Connecting your backup storage'
    case 'backup-run': return parts(a.mode === 'read' ? 'Reading the latest off-site backup' : 'Backing up your records', wait)
    case 'backup-test': return job.stage === 'copy' ? 'Sending the off-site copy' : 'Sending a test file to your backup'
    case 'chat-reply': return 'Relio is replying in Chat'
  }
}

const chatLink = (chatId: string): To => ({ path: '/chat', query: { id: chatId } })

/** What solves a failure, by its kind. Trying again is the answer when nothing else is. */
function fixOf(job: JobView): JobSays['fix'] {
  const kind = job.error?.class ?? ''
  const a = job.about
  if (a.kind === 'chat-reply') return { label: 'Open the chat', to: chatLink(a.chatId) }
  if (kind === 'mail-signIn') return { label: 'Enter the password', to: { path: '/settings', hash: '#email' } }
  if (kind === 'ai-off') return { label: 'Turn on AI reading', to: { path: '/settings', hash: '#ai-reading' } }
  if (kind === 'refused-423' && a.kind === 'read-documents' && a.documentId) return { label: 'Enter the password', to: { path: '/records', query: { document: a.documentId } } }
  if (a.kind === 'backup-test' || a.kind === 'backup-run' || a.kind === 'backup-connect') return { label: 'Open backup settings', to: { path: '/settings', hash: '#backup' } }
  return 'retry'
}

const MAIL_FIX: Record<string, JobSays['fix']> = { signIn: { label: 'Enter the password', to: { path: '/settings', hash: '#email' } } }

export function jobSays(job: JobView): JobSays {
  const a = job.about
  if (isActive(job)) return { tone: 'busy', text: job.stopping ? parts(busySays(job), 'stopping after this one') : busySays(job), stop: job.canStop && !job.stopping }

  if (job.state === 'failed') {
    const kept = (a.kind === 'keep-emails' || a.kind === 'keep-found') && a.kept > 0
    const sofar = kept ? `${a.kept} of ${a.asked} kept so far.` : a.kind === 'read-documents' && a.what !== 'one' && a.tally.read ? `${a.tally.read} of ${a.asked} read so far.` : undefined
    return { tone: 'bad', text: job.error?.message ?? 'Something went wrong. Try again.', detail: sofar, fix: fixOf(job), undo: kept }
  }

  const stopped = job.state === 'cancelled'
  switch (a.kind) {
    case 'keep-emails':
    case 'keep-found': {
      const says = keptSays(a)
      return { ...says, text: stopped ? parts('Stopped', says.text) : says.text, undo: a.kept > 0 }
    }
    case 'read-documents': {
      const says = readSays(a)
      return { ...says, text: stopped ? parts('Stopped', says.text) : says.text }
    }
    case 'check-mail':
      if (a.problem) return { tone: 'bad', text: a.problem === 'signIn' ? `Relio can no longer sign in to ${a.address}` : `${a.address} could not be checked`, fix: MAIL_FIX[a.problem] ?? 'retry' }
      return { tone: 'ok', text: parts(stopped ? 'Stopped checking' : `Checked ${a.address}`, a.found ? `${plural(a.found, 'email')} to look at` : 'nothing new'), see: a.found ? { label: 'See', to: '/emails' } : undefined }
    case 'look-through':
      if (a.problem && !a.found) return { tone: 'bad', text: a.problem === 'signIn' ? 'Relio can no longer sign in to a mailbox' : `Your ${a.year} email could not be looked through`, fix: MAIL_FIX[a.problem] ?? 'retry' }
      return {
        tone: a.problem ? 'warn' : 'ok',
        text: parts(stopped ? `Stopped looking through ${a.year}` : a.finished ? `Looked through your ${a.year} email` : `Part of your ${a.year} email looked through`, a.found ? `${plural(a.found, 'email')} to look at` : 'nothing found'),
        detail: !stopped && !a.finished ? 'Relio goes on with the rest every hour.' : undefined,
        see: a.found ? { label: 'See', to: '/emails' } : undefined,
      }
    case 'search-mail':
      return stopped ? { tone: 'ok', text: 'Stopped looking in your email' }
        : { tone: 'ok', text: a.hits ? `${plural(a.hits, 'email')} found` : 'Nothing found in your email', see: { label: 'See', to: { path: '/emails', query: { search: job.id } } } }
    case 'rule-watch': return { tone: 'ok', text: 'Weekly check finished', see: { label: 'Results', to: '/rules#news' } }
    case 'rule-draft':
      return { tone: 'ok', text: `Relio has read ${a.title}`, see: a.draftId ? { label: 'See', to: `/rules/drafts/${a.draftId}` } : undefined }
    case 'backup-connect': return { tone: 'ok', text: stopped ? 'Sign-in stopped' : 'Backup storage connected', see: { label: 'See', to: '/settings#backup' } }
    case 'backup-run': return { tone: 'ok', text: a.mode === 'read' ? 'Restore test passed' : 'Backup complete', see: { label: 'See', to: '/settings#backup' } }
    case 'backup-test':
      if (job.stage === 'copy') return a.ok ? { tone: 'ok', text: 'Off-site copy complete' }
        : { tone: 'bad', text: 'Off-site copy failed', fix: { label: 'Open backup settings', to: '/settings#backup' } }
      return a.ok ? { tone: 'ok', text: 'The test file arrived at your backup' }
        : { tone: 'bad', text: 'The test file did not arrive at your backup', fix: { label: 'Open backup settings', to: { path: '/settings', hash: '#backup' } } }
    case 'chat-reply':
      return { tone: 'ok', text: 'Relio replied in Chat', see: { label: 'See', to: chatLink(a.chatId) } }
  }
}

/** What a button that started a task says while it runs. */
export const jobProgress = (job: JobView): string => busySays(job)
