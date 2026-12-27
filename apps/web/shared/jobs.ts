import type { MailProblem } from './mail'
import type { OffsiteProblem } from './offsite'
import type { ReadJob, ReadTally } from './read-many'
import type { ReadProblem } from './read-problems'

/** What the server can go on with after the request that asked for it has ended. */
export const JOB_KINDS = ['keep-emails', 'keep-found', 'read-documents', 'check-mail', 'look-through', 'search-mail', 'rule-watch', 'rule-draft', 'backup-test', 'backup-connect', 'backup-run', 'chat-reply'] as const
export type JobKind = typeof JOB_KINDS[number]
export type JobState = 'queued' | 'running' | 'done' | 'failed' | 'cancelled'

/** How keeping emails went, counted over the emails asked for. */
export interface KeptAbout {
  asked: number
  kept: number
  /** No longer in the mailbox. */
  gone: number
  /** In Records already, so nothing was added. Only for emails a search found. */
  already: number
  /** Could not be fetched or saved. They stay where they were. */
  failed: number
  /** Why the first of those failed, in Relio's words. */
  reason: string | null
  /** Locked files that an AI service could not read. */
  locked: number
  /** Documents kept that are money received, which wait for the person to say what the money is. */
  received: number
  /** Claims the readings suggested. */
  claims: number
  /** Files a reading failed on. */
  unread: number
  /** The year each file is in now, and those of them that are not the year their email was sent. */
  years: number[]
  elsewhere: number[]
  /** The year the page was showing, to say where files of another year went. */
  thisYear: number | null
}

export interface ReadAbout {
  what: ReadJob | 'one'
  asked: number
  tally: ReadTally
  /** Why each one that was not read was not, counted by kind. */
  problems: Partial<Record<ReadProblem, number>>
  /** What the AI service said when the rest were given up on. */
  gaveUp: string | null
  /** The one document, when only one was asked for. */
  documentId: string | null
}

export type JobAbout =
  | ({ kind: 'keep-emails' | 'keep-found' } & KeptAbout)
  | ({ kind: 'read-documents' } & ReadAbout)
  | { kind: 'check-mail', address: string, found: number, problem: MailProblem | null }
  | { kind: 'look-through', year: number, mailboxes: number, found: number, problem: MailProblem | null, /** Every mailbox is through the year. Otherwise the hourly check goes on. */ finished: boolean }
  | { kind: 'search-mail', /** The months of a job's payslips that were looked for. Null for a search in the person's own words. */ months: string[] | null, hits: number }
  | { kind: 'rule-watch' }
  | { kind: 'rule-draft', title: string, draftId: string | null }
  | { kind: 'backup-connect', provider: 'google' | 'dropbox' }
  | { kind: 'backup-run', mode: 'backup' | 'read' }
  | { kind: 'backup-test', ok: boolean, problem: OffsiteProblem | null }
  | { kind: 'chat-reply', chatId: string }

export interface JobView {
  id: string
  kind: JobKind
  personId: string | null
  state: JobState
  stage: string | null
  done: number
  total: number
  /** Asked to stop, and still on its last item. */
  stopping: boolean
  /** Whether it can be stopped part way. */
  canStop: boolean
  createdAt: string
  finishedAt: string | null
  error: { class: string, message: string } | null
  about: JobAbout
}

/** The whole of what a job came to, for the page that asked for it. */
export interface JobDetail<Out = unknown> extends JobView { out: Out | null }

export const isActive = ({ state }: Pick<JobView, 'state'>): boolean => state === 'queued' || state === 'running'
