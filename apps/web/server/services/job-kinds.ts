import { and, eq, inArray, isNull } from 'drizzle-orm'
import type { Db } from '../../db/client'
import { documents, mailYears } from '../../db/schema'
import type { JobAbout, KeptAbout } from '../../shared/jobs'
import type { MailProblem } from '../../shared/mail'
import type { OffsiteProblem, OffsiteView } from '../../shared/offsite'
import { GIVE_UP_AFTER, noneRead, outcomeOf, sendsNext, sortedAs, tally, type ReadJob, type ReadOutcome, type Sorted } from '../../shared/read-many'
import type { ReadProblem } from '../../shared/read-problems'
import type { ServiceModel } from '../lib/ai-service'
import type { AskForProposals, AskModel } from '../lib/ask-model'
import type { JudgeMail } from '../lib/judge-mail'
import type { WithMail } from '../lib/mail'
import { describeError } from '../utils/describe-error'
import type { Vault } from './documents'
import { errorOf, JobFailed, type JobKindOf, type JobKinds, type Running } from './jobs'
import { listFound, lookForMail, lookForPayslips, pickOffers, type FoundReady, type FoundRef, type Looked, type PickOffer } from './mail-search'
import { checkMailbox, keepEach, keptAlready, leaveUnread, readKept, restoreFinds, stopLookingThrough, type KeptOne, type KeptReading } from './mailboxes'
import { failureOf } from './read-outcome'
import { readWithProvider, type ReadResult } from './reading'
import { runWatch } from './rule-watch'
import { getPage } from './site-reader'
import { draftFromNotice, draftFromRead, type TextToRead } from './rule-drafts'

/** Everything a job reaches outside the database, so that a test can stand in for each. */
export interface JobDeps {
  vault: Vault
  withMail: WithMail
  today: () => string
  /** The AI service in use, or a saved one by its id. Null when reading is off. */
  service: (id?: string) => Promise<ServiceModel | null>
  ask: (service: ServiceModel) => AskModel
  judge: (service: ServiceModel) => JudgeMail
  proposals: (service: ServiceModel) => AskForProposals
  /** How the test file the backup service was asked for stands. Null when no destination is connected. */
  authorize: (job: Running<ConnectInput, never, null>) => Promise<void>
  backupRun: (mode: 'backup' | 'read') => Promise<void>
  backupTest: () => Promise<NonNullable<OffsiteView['destination']>['test'] | { state: 'copying' | 'copied' } | { state: 'copyFailed', problem: OffsiteProblem } | null>
  wait: (ms: number) => Promise<void>
}

const AI_OFF = 'AI reading is off. Turn it on in Settings.'

// ---- Keeping emails

export interface KeepInput { ids: string[], thisYear: number | null }
export interface KeepFoundInput { person: string, refs: FoundRef[], pay: boolean }
export type KeepItem =
  | ({ step: 'keep' } & KeptOne)
  | ({ step: 'read', id: string } & KeptReading)
  | ({ step: 'listed' } & FoundReady)
export interface KeepFoundOut { offers: PickOffer[] }

const keptIds = (items: readonly KeepItem[]): string[] => items.flatMap(i => i.step === 'keep' && i.state === 'kept' ? [i.id] : [])

function keptAbout(asked: number, thisYear: number | null, items: readonly KeepItem[]): KeptAbout {
  const about: KeptAbout = { asked, kept: 0, gone: 0, already: 0, failed: 0, reason: null, locked: 0, received: 0, claims: 0, unread: 0, years: [], elsewhere: [], thisYear }
  for (const item of items) {
    if (item.step === 'listed') {
      about.gone += item.gone
      about.already += item.already
    }
    else if (item.step === 'read') {
      about.claims += item.claims
      about.unread += item.unread
      about.years.push(...item.years)
      about.elsewhere.push(...item.elsewhere)
    }
    else if (item.state === 'gone') about.gone++
    else if (item.state === 'failed') {
      about.failed++
      about.reason ??= item.reason
    }
    else if (item.state === 'kept') {
      about.kept++
      about.locked += item.locked
      about.received += item.received.length
      about.years.push(...item.years)
      about.elsewhere.push(...item.elsewhere)
    }
  }
  return about
}

// ---- Reading documents

export interface ReadInput { what: ReadJob | 'one', ids: string[], serviceId?: string }
export interface ReadItem {
  id: string
  outcome: ReadOutcome
  /** Read, and found to be for another year than it was filed under. */
  moved: boolean
  sorted?: Sorted
  /** Why nothing was kept from it, as a kind. */
  problem: ReadProblem | null
  detail: string | null
  /** The same in Relio's words, for one that failed. */
  message: string | null
}
export interface ReadOut { /** The whole reading, when one document was asked for. */ result: ReadResult | null, /** What the AI service said when the rest were given up on. */ gaveUp: string | null }

// ---- Mailboxes

export interface CheckInput { mailboxId: string, address: string }
export interface CheckOut { found: number, problem: MailProblem | null }
export interface LookThroughInput { year: number, boxes: { id: string, address: string }[] }
export interface LookThroughItem { mailboxId: string, found: number, problem: MailProblem | null }
export interface LookThroughOut { finished: boolean }
export type SearchInput = { person: string, job: string, months: string[] } | { person: string, text: string, month: string | null }

export type DraftInput = { noticeId: string, title: string } | TextToRead
export interface DraftOut { draftId: string }
export type ConnectInput = { provider: 'google' } | { provider: 'dropbox', code: string }
export interface BackupTestOut { ok: boolean, problem: OffsiteProblem | null }
export interface ChatReplyInput { chatId: string }

/** A check waits this long for one that is already going through the mailbox, such as the hourly one. */
const BUSY_TRIES = 200
const BUSY_WAIT_MS = 3000
const TEST_TRIES = 150
const TEST_WAIT_MS = 2000

export function jobKinds(db: Db, deps: JobDeps): JobKinds {
  const { vault, withMail } = deps

  /** Keeps the emails one at a time, then has the files of each read. Both parts go on from where a restart left them. */
  async function keepAndRead(job: Running<unknown, KeepItem, unknown>, ids: string[]): Promise<void> {
    const service = await deps.service()
    const before = new Set(job.items.flatMap(i => i.step === 'keep' ? [i.id] : []))
    const todo = ids.filter(id => !before.has(id))
    let kept = before.size
    await job.progress({ stage: 'keep', done: kept, total: ids.length })
    let stopped = await job.stopping()
    if (todo.length && !stopped) {
      const resumed = job.attempt > 1
      await keepEach(db, vault, todo, { withMail, reads: service !== null, today: deps.today(), ...(resumed ? { since: job.createdAt } : {}) }, async (one) => {
        // Cut off after this email was kept and before that was written down: it is this job's, and is said to be.
        const mine = resumed && one.state === 'handled' && one.status !== 'dismissed' ? await keptAlready(db, one.id) : null
        await job.record({ step: 'keep', ...(mine ?? one) }, { done: ++kept })
        stopped = await job.stopping()
        return !stopped
      })
    }
    const read = new Set(job.items.flatMap(i => i.step === 'read' ? [i.id] : []))
    const toRead = job.items.flatMap(i => i.step === 'keep' && i.state === 'kept' && i.toRead ? [i.id] : [])
    const left = toRead.filter(id => !read.has(id))
    if (!service || !left.length) return
    const ask = deps.ask(service)
    let done = read.size
    for (const [i, id] of left.entries()) {
      if (stopped || await job.stopping()) {
        await leaveUnread(db, left.slice(i))
        return
      }
      await job.progress({ stage: 'read', done, total: toRead.length })
      let reading: KeptReading
      try { reading = await readKept(db, vault, id, ask, deps.today(), job.attempt > 1) }
      catch (error) {
        console.warn(`jobs: the files of a kept email could not be read\n${describeError(error)}`)
        reading = { claims: 0, unread: 1, elsewhere: [], years: [] }
      }
      await job.record({ step: 'read', id, ...reading }, { done: ++done })
    }
  }
  const takeBack = (_db: Db, items: readonly KeepItem[]): Promise<void> => restoreFinds(db, vault.key, keptIds(items))

  const keepEmails: JobKindOf<KeepInput, KeepItem, null> = {
    lane: 'keep', onRestart: 'resume', canStop: true,
    run: async (job) => {
      await keepAndRead(job, job.input.ids)
      return null
    },
    about: ({ ids, thisYear }, items) => ({ kind: 'keep-emails', ...keptAbout(ids.length, thisYear, items) }),
    undo: takeBack,
  }

  const keepFound: JobKindOf<KeepFoundInput, KeepItem, KeepFoundOut> = {
    lane: 'keep', onRestart: 'resume', canStop: true,
    run: async (job) => {
      const { person, refs, pay } = job.input
      // Listed once. After a restart the same list is kept, so an email that was kept before it is not taken for one that was in Records all along.
      let listed = job.items.find(i => i.step === 'listed')
      if (!listed) {
        listed = { step: 'listed', ...await listFound(db, vault.key, person, refs, pay, withMail) }
        await job.record(listed)
      }
      await keepAndRead(job, listed.ids)
      return { offers: await pickOffers(db, listed.heads, keptIds(job.items)) }
    },
    about: ({ refs }, items) => ({ kind: 'keep-found', ...keptAbout(refs.length, null, items) }),
    undo: takeBack,
  }

  const readDocuments: JobKindOf<ReadInput, ReadItem, ReadOut> = {
    lane: 'read', onRestart: 'resume', canStop: true,
    run: async (job) => {
      const { what, ids, serviceId } = job.input
      const service = await deps.service(serviceId)
      if (!service) throw new JobFailed('ai-off', AI_OFF)
      const ask = deps.ask(service)
      // One document is the person waiting for that one: why it failed is the whole answer.
      if (what === 'one') {
        const [id] = ids
        if (!id) return { result: null, gaveUp: null }
        const result = await readWithProvider(db, vault, id, ask, deps.today())
        await job.record({ id, outcome: 'read', moved: false, problem: result.shortfall?.problem ?? null, detail: result.shortfall?.detail ?? null, message: null }, { done: 1, total: 1 })
        return { result, gaveUp: null }
      }
      const done = new Set(job.items.map(i => i.id))
      const left = ids.filter(id => !done.has(id))
      let count = done.size
      let failures = 0
      let said: string | null = null
      await job.progress({ done: count, total: ids.length })
      for (const id of left) {
        if (!sendsNext({ stopped: await job.stopping(), failures })) break
        const [before] = await db.select({ year: documents.year }).from(documents).where(eq(documents.id, id))
        let item: ReadItem
        try {
          const result = await readWithProvider(db, vault, id, ask, deps.today())
          // A payslip counts once its figures are kept. Anything else counts once it is read, since reading is what sorts it.
          const outcome = what === 'payslips' ? outcomeOf(result) : 'read'
          item = { id, outcome, moved: before !== undefined && result.year !== before.year, ...(what === 'documents' ? { sorted: sortedAs(result) } : {}), problem: result.shortfall?.problem ?? null, detail: result.shortfall?.detail ?? null, message: null }
          failures = 0
        }
        catch (error) {
          const { problem, detail } = failureOf(error)
          const { message, expected } = errorOf(error)
          if (!expected) console.error(`jobs: a document could not be read\n${describeError(error)}`)
          item = { id, outcome: problem === 'locked' ? 'locked' : 'failed', moved: false, problem, detail, message }
          // A locked file says nothing about the service, so it neither counts towards giving up nor clears it.
          if (problem !== 'locked') {
            failures++
            said = message
          }
        }
        await job.record(item, { done: ++count })
      }
      return { result: null, gaveUp: failures >= GIVE_UP_AFTER && count < ids.length ? said : null }
    },
    about: ({ what, ids }, items, out) => {
      let counts = noneRead()
      const problems: Partial<Record<ReadProblem, number>> = {}
      for (const { outcome, moved, sorted, problem } of items) {
        counts = tally(counts, outcome, moved, sorted)
        if (problem && outcome !== 'read') problems[problem] = (problems[problem] ?? 0) + 1
      }
      return { kind: 'read-documents', what, asked: ids.length, tally: { ...counts, left: ids.length - items.length }, problems, gaveUp: out?.gaveUp ?? null, documentId: ids.length === 1 ? ids[0] ?? null : null }
    },
  }

  /** Goes through one mailbox. One that is being checked already, by the hourly check, is waited for. */
  async function checkOne(job: Running<unknown, unknown, unknown>, mailboxId: string): Promise<CheckOut> {
    for (let i = 0; i < BUSY_TRIES; i++) {
      if (await job.stopping()) return { found: 0, problem: null }
      const service = await deps.service()
      const checked = await checkMailbox(db, vault.key, mailboxId, {
        withMail, judge: service && deps.judge(service), today: deps.today(), stop: job.stopping, opened: done => job.progress({ stage: 'open', done }),
      })
      if (checked) return checked
      await deps.wait(BUSY_WAIT_MS)
    }
    throw new JobFailed('busy', 'This mailbox is still being checked. Try again in a few minutes.')
  }

  const checkMail: JobKindOf<CheckInput, never, CheckOut> = {
    lane: 'check', onRestart: 'resume', canStop: true,
    run: job => checkOne(job, job.input.mailboxId),
    about: ({ address }, _items, out) => ({ kind: 'check-mail', address, found: out?.found ?? 0, problem: out?.problem ?? null }),
  }

  const lookThrough: JobKindOf<LookThroughInput, LookThroughItem, LookThroughOut> = {
    lane: 'check', onRestart: 'resume', canStop: true,
    run: async (job) => {
      const { year, boxes } = job.input
      const ids = boxes.map(b => b.id)
      const done = new Set(job.items.map(i => i.mailboxId))
      for (const { id } of boxes) {
        if (done.has(id)) continue
        const checked = await checkOne(job, id)
        if (await job.stopping()) {
          // Stopped for good: the hourly check does not take the year up again.
          await stopLookingThrough(db, year, ids)
          return { finished: false }
        }
        await job.record({ mailboxId: id, ...checked })
      }
      const open = ids.length ? await db.select({ id: mailYears.mailboxId }).from(mailYears).where(and(eq(mailYears.year, year), inArray(mailYears.mailboxId, ids), isNull(mailYears.doneAt))) : []
      return { finished: !open.length }
    },
    about: ({ year, boxes }, items, out) => ({
      kind: 'look-through', year, mailboxes: boxes.length, found: items.reduce((sum, i) => sum + i.found, 0), problem: items.find(i => i.problem)?.problem ?? null, finished: out?.finished ?? false,
    }),
  }

  const searchMail: JobKindOf<SearchInput, never, Looked> = {
    // Only reads, so it never waits behind a keeping or a check.
    lane: 'search', onRestart: 'resume', canStop: true,
    run: ({ input, stopping }) => {
      const look = { withMail, today: deps.today(), stop: stopping }
      return 'job' in input ? lookForPayslips(db, vault.key, input.person, input.job, input.months, look) : lookForMail(db, vault.key, input.person, input.text, input.month, look)
    },
    about: (input, _items, out) => ({ kind: 'search-mail', months: 'job' in input ? input.months : null, hits: out?.hits.length ?? 0 }),
  }

  const ruleDraft: JobKindOf<DraftInput, never, DraftOut> = {
    // The same text gives the draft it already made, so reading it again after a restart makes one draft.
    lane: 'rules', onRestart: 'resume', canStop: false,
    run: async ({ input }) => {
      const service = await deps.service()
      if (!service) throw new JobFailed('ai-off', AI_OFF)
      const ask = deps.proposals(service)
      return { draftId: 'noticeId' in input ? await draftFromNotice(db, vault.key, input.noticeId, ask) : await draftFromRead(db, vault.key, input, ask) }
    },
    about: ({ title }, _items, out) => ({ kind: 'rule-draft', title, draftId: out?.draftId ?? null }),
  }

  const backupConnect: JobKindOf<ConnectInput, never, null> = {
    lane: 'backup', onRestart: 'fail', canStop: true,
    restarted: 'Relio restarted. Connect again in Backup.',
    run: async job => { await deps.authorize(job); return null },
    about: ({ provider }) => ({ kind: 'backup-connect', provider }),
  }

  const backupRun: JobKindOf<{ mode: 'backup' | 'read' }, never, null> = {
    lane: 'backup', onRestart: 'fail', canStop: false,
    restarted: 'Relio restarted. Check backup history before trying again.',
    run: async job => {
      await job.progress({ stage: job.input.mode })
      await deps.backupRun(job.input.mode)
      return null
    },
    about: ({ mode }) => ({ kind: 'backup-run', mode }),
  }

  const backupTest: JobKindOf<Record<string, never>, never, BackupTestOut> = {
    // The request is with the backup service already. This only waits for its answer.
    lane: 'backup', onRestart: 'resume', canStop: false,
    run: async job => {
      let copying = false
      for (let i = 0; i < (copying ? 4320 : TEST_TRIES); i++) {
        const test = await deps.backupTest()
        if (!test) throw new JobFailed('gone', 'The backup destination was disconnected before the test file arrived.')
        if (test.state === 'copying' || test.state === 'copied' || test.state === 'copyFailed') {
          if (!copying) await job.progress({ stage: 'copy' })
          copying = true
        }
        if (test.state === 'ok' || test.state === 'copied') return { ok: true, problem: null }
        if (test.state === 'failed' || test.state === 'copyFailed') return { ok: false, problem: test.problem }
        await deps.wait(copying ? 5000 : TEST_WAIT_MS)
      }
      throw new JobFailed('no-answer', 'The backup service did not answer. Check that it is running.')
    },
    about: (_input, _items, out) => ({ kind: 'backup-test', ok: out?.ok ?? false, problem: out?.problem ?? null }),
  }

  const chatReply: JobKindOf<ChatReplyInput, never, null> = {
    // Written by the chat itself, which keeps the reply going. It is only listed here, and a reply cannot go on after a restart.
    lane: 'chat', onRestart: 'fail', canStop: false, restarted: 'Relio restarted while it was replying. Open the chat and press Try again.',
    run: () => Promise.reject(new JobFailed('not-started', 'This reply was never started.')),
    about: ({ chatId }): JobAbout => ({ kind: 'chat-reply', chatId }),
  }

  return {
    'rule-watch': {
      lane: 'watch', onRestart: 'resume', canStop: false,
      run: async () => { await runWatch(db, getPage, deps.wait); return null },
      about: () => ({ kind: 'rule-watch' }),
    },
    'keep-emails': keepEmails, 'keep-found': keepFound, 'read-documents': readDocuments, 'check-mail': checkMail, 'look-through': lookThrough,
    'search-mail': searchMail, 'rule-draft': ruleDraft, 'backup-test': backupTest, 'backup-run': backupRun, 'backup-connect': backupConnect, 'chat-reply': chatReply,
  }
}
