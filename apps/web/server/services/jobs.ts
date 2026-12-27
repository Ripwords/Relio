import { createHash } from 'node:crypto'
import { and, asc, eq, inArray, isNull, lt, or, sql } from 'drizzle-orm'
import { isError } from 'h3'
import type { Db } from '../../db/client'
import { jobs } from '../../db/schema'
import type { JobAbout, JobDetail, JobKind, JobState, JobView } from '../../shared/jobs'
import { ReadingFailed } from '../lib/ai-service'
import { MailFailed } from '../lib/mail'
import { decryptText, encryptText } from '../utils/encryption'
import { describeError } from '../utils/describe-error'
import { canonical, found, refuse } from './common'

type Row = typeof jobs.$inferSelect

/** How each item ended, and what the whole came to. Kept encrypted, and written again as each item ends. */
interface Kept { items: never[], out: unknown }

/** A failure with words for the person. Anything else that is thrown is logged by its kind and shown as a plain line. */
export class JobFailed extends Error {
  constructor(readonly kind: string, message: string) { super(message) }
}

/** The server is going away. Nothing more is written, so the job is found as it stood when the server starts again. */
class Halted extends Error {}

export interface Running<In, Item, Out> {
  id: string
  personId: string | null
  input: In
  /** What was written down before the server last stopped. A job that is started again goes on after these. */
  items: readonly Item[]
  /** How many times it was started. More than one means the server stopped part way. */
  attempt: number
  /** When it was asked for. */
  createdAt: Date
  /** Writes down how one item ended, with how far the work is. What the item did is already saved by then. */
  record(item: Item, progress?: Progress): Promise<void>
  progress(progress: Progress): Promise<void>
  /** Whether the person asked to stop. Asked between items, never in the middle of one. */
  stopping(): Promise<boolean>
}
export interface Progress { stage?: string | null, done?: number, total?: number }

export interface JobKindOf<In, Item, Out> {
  /** Jobs in one lane run one after another, in the order they were asked for. */
  lane: string
  /**
   * What happens to one that was running when the server stopped. `resume` starts it again after the items written down,
   * which is right when doing the item in flight a second time changes nothing. `fail` ends it with Try again.
   */
  onRestart: 'resume' | 'fail'
  canStop: boolean
  /** What to say when the server stopped during one that cannot go on. */
  restarted?: string
  run(job: Running<In, Item, Out>): Promise<Out>
  /** What the app's activity line needs: counts and names, never the whole result. */
  about(input: In, items: readonly Item[], out: Out | null): JobAbout
  /** Takes back what the job did, where that can be taken back. */
  undo?(db: Db, items: readonly Item[], out: Out | null): Promise<void>
}
/** Each kind has its own input and result, which only the kind itself reads. */
export type JobKinds = Partial<Record<JobKind, JobKindOf<never, never, unknown>>>

/** A job is given up on after the server stopped during it this many times: it may be what stops the server. */
const MOST_ATTEMPTS = 3
const KEPT_DAYS = 30
const RESTARTED = 'Relio restarted before this finished. Nothing was lost.'
const UNKNOWN = 'Something went wrong. Try again.'

const open = (state: JobState): boolean => state === 'queued' || state === 'running'

/** What to say about an error, in Relio's own words. An error's message can hold what someone typed or what a file says. */
export function errorOf(error: unknown): { class: string, message: string, expected: boolean } {
  if (error instanceof JobFailed) return { class: error.kind, message: error.message, expected: true }
  if (error instanceof ReadingFailed) return { class: `ai-${error.reason}`, message: error.message, expected: true }
  if (error instanceof MailFailed) return { class: `mail-${error.why}`, message: error.why === 'signIn' ? 'The mail server did not accept this address and password.' : 'The mail server could not be reached.', expected: true }
  // A refusal is written for the person, and is shown as written everywhere else too.
  if (isError(error) && error.statusCode < 500 && error.statusMessage) return { class: `refused-${error.statusCode}`, message: error.statusMessage, expected: true }
  return { class: error instanceof Error ? error.name : 'unknown', message: UNKNOWN, expected: false }
}

export function createJobs(db: Db, secret: string, kinds: JobKinds) {
  const busy = new Set<string>()
  let halted = false
  let waiters: (() => void)[] = []

  const read = <T>(text: string): T => JSON.parse(decryptText(text, secret)) as T
  const write = (value: unknown): string => encryptText(JSON.stringify(value), secret)
  const keptOf = (row: Row): Kept => row.result ? read<Kept>(row.result) : { items: [], out: null }
  const kindOf = (kind: JobKind) => {
    const known = kinds[kind]
    if (!known) throw new Error(`No job of kind ${kind}`)
    return known
  }

  function view(row: Row): JobView {
    const { items, out } = keptOf(row)
    return {
      id: row.id, kind: row.kind, personId: row.personId, state: row.state, stage: row.stage, done: row.done, total: row.total,
      stopping: row.cancelRequested && open(row.state), canStop: kindOf(row.kind).canStop,
      createdAt: row.createdAt.toISOString(), finishedAt: row.finishedAt?.toISOString() ?? null,
      error: row.errorClass ? { class: row.errorClass, message: row.errorMessage ?? UNKNOWN } : null,
      about: kindOf(row.kind).about(read(row.input), items, out),
    }
  }
  const rowOf = async (id: string): Promise<Row> => found((await db.select().from(jobs).where(eq(jobs.id, id)))[0], 'task')

  /**
   * Asks for work, and answers at once. Asking again for the same thing while it waits or runs gives back that same job,
   * so a second press or a request sent twice starts nothing new. `key` says what "the same thing" is when the input alone does not.
   */
  async function add<In>(kind: JobKind, personId: string | null, input: In, options: { total?: number, key?: string, state?: 'queued' | 'running' } = {}): Promise<JobView & { fresh: boolean }> {
    kindOf(kind)
    const key = createHash('sha256').update(`${kind}\n${personId ?? ''}\n${options.key ?? canonical(input)}`).digest('hex')
    const state = options.state ?? 'queued'
    const [row] = await db.insert(jobs).values({ kind, personId, key, input: write(input), total: options.total ?? 0, state, ...(state === 'running' ? { startedAt: new Date(), attempts: 1 } : {}) })
      .onConflictDoNothing().returning()
    if (row) {
      kick()
      return { ...view(row), fresh: true }
    }
    const [same] = await db.select().from(jobs).where(and(eq(jobs.key, key), inArray(jobs.state, ['queued', 'running'])))
    // It ended between the two statements. Then this press is a new one.
    if (!same) return add(kind, personId, input, options)
    return { ...view(same), fresh: false }
  }

  async function finish(id: string, state: Exclude<JobState, 'queued' | 'running'>, error?: { class: string, message: string }, seen = false): Promise<void> {
    const now = new Date()
    await db.update(jobs).set({ state, finishedAt: now, errorClass: error?.class ?? null, errorMessage: error?.message ?? null, ...(seen ? { seenAt: now } : {}) })
      .where(and(eq(jobs.id, id), inArray(jobs.state, ['queued', 'running'])))
  }

  async function runOne(row: Row): Promise<void> {
    const kind = kindOf(row.kind)
    const kept = keptOf(row)
    const save = async (progress: Progress = {}): Promise<void> => {
      if (halted) throw new Halted()
      await db.update(jobs).set({ result: write(kept), ...('stage' in progress ? { stage: progress.stage } : {}), ...(progress.done === undefined ? {} : { done: progress.done }), ...(progress.total === undefined ? {} : { total: progress.total }) })
        .where(eq(jobs.id, row.id))
    }
    try {
      kept.out = await kind.run({
        id: row.id, personId: row.personId, input: read(row.input), items: kept.items, attempt: row.attempts, createdAt: row.createdAt,
        record: async (item, progress) => {
          kept.items.push(item)
          await save(progress)
        },
        progress: save,
        stopping: async () => {
          if (halted) throw new Halted()
          return (await db.select({ stop: jobs.cancelRequested }).from(jobs).where(eq(jobs.id, row.id)))[0]?.stop ?? true
        },
      })
      await save()
      const [{ stop } = { stop: false }] = await db.select({ stop: jobs.cancelRequested }).from(jobs).where(eq(jobs.id, row.id))
      // Scheduled checks report per source in News. Do not ask the owner to dismiss a routine completion.
      await finish(row.id, stop && kind.canStop ? 'cancelled' : 'done', undefined, row.kind === 'rule-watch')
    }
    catch (error) {
      // The row stays as it is, to be found when the server starts again.
      if (halted || error instanceof Halted) return
      const { expected, ...said } = errorOf(error)
      if (!expected) console.error(`jobs: ${row.kind} ${row.id} failed\n${describeError(error)}`)
      await finish(row.id, 'failed', said).catch(() => {})
    }
  }

  async function next(lane: string): Promise<Row | undefined> {
    const own = (Object.keys(kinds) as JobKind[]).filter(k => kinds[k]?.lane === lane)
    const [waiting] = await db.select({ id: jobs.id }).from(jobs).where(and(eq(jobs.state, 'queued'), inArray(jobs.kind, own))).orderBy(asc(jobs.createdAt), asc(jobs.id)).limit(1)
    if (!waiting) return undefined
    const [row] = await db.update(jobs).set({ state: 'running', startedAt: new Date(), attempts: sql`${jobs.attempts} + 1` }).where(and(eq(jobs.id, waiting.id), eq(jobs.state, 'queued'))).returning()
    // Stopped before it began.
    return row ?? next(lane)
  }

  async function work(lane: string): Promise<void> {
    if (halted || busy.has(lane)) return
    busy.add(lane)
    try {
      for (let row = await next(lane); row && !halted; row = await next(lane)) await runOne(row)
    }
    catch (error) { console.error(`jobs: the ${lane} lane stopped\n${describeError(error)}`) }
    finally {
      busy.delete(lane)
      if (!busy.size) {
        const done = waiters
        waiters = []
        for (const go of done) go()
      }
    }
  }

  /** Starts whatever is waiting. Safe to call at any time. */
  function kick(): void {
    for (const lane of new Set(Object.values(kinds).map(k => k.lane))) void work(lane)
  }

  /**
   * At start. Whatever was running when the server stopped is either put back in line, to go on after the items it had written down,
   * or ended with Try again, as its kind says. Nothing else can be running: there is one server.
   */
  async function recover(): Promise<{ resumed: number, failed: number }> {
    const left = await db.select().from(jobs).where(eq(jobs.state, 'running'))
    let resumed = 0
    for (const row of left) {
      if (kinds[row.kind]?.onRestart === 'resume' && row.attempts < MOST_ATTEMPTS) {
        await db.update(jobs).set({ state: 'queued' }).where(eq(jobs.id, row.id))
        resumed++
      }
      else await finish(row.id, 'failed', { class: 'restarted', message: kinds[row.kind]?.restarted ?? RESTARTED })
    }
    kick()
    return { resumed, failed: left.length - resumed }
  }

  /** Stops after the item it is on. One that has not begun is simply taken out of the line. */
  async function cancel(id: string): Promise<JobView> {
    const row = await rowOf(id)
    if (!kindOf(row.kind).canStop) throw refuse('This cannot be stopped part way.', 409)
    const [waiting] = await db.update(jobs).set({ state: 'cancelled', finishedAt: new Date(), seenAt: new Date(), cancelRequested: true })
      .where(and(eq(jobs.id, id), eq(jobs.state, 'queued'))).returning({ id: jobs.id })
    if (!waiting) await db.update(jobs).set({ cancelRequested: true }).where(and(eq(jobs.id, id), eq(jobs.state, 'running')))
    return view(await rowOf(id))
  }

  /** Puts a job that failed or was stopped back in line. It goes on after the items it had finished. */
  async function retry(id: string): Promise<JobView> {
    const row = await rowOf(id)
    if (open(row.state)) return view(row)
    if (row.state === 'done') throw refuse('This already finished.', 409)
    const [same] = await db.select().from(jobs).where(and(eq(jobs.key, row.key), inArray(jobs.state, ['queued', 'running'])))
    if (same) {
      await db.update(jobs).set({ seenAt: new Date() }).where(eq(jobs.id, id))
      return view(same)
    }
    await db.update(jobs).set({ state: 'queued', cancelRequested: false, errorClass: null, errorMessage: null, finishedAt: null, seenAt: null, attempts: 0 }).where(eq(jobs.id, id))
    kick()
    return view(await rowOf(id))
  }

  /** The person saw how it ended, so it leaves the activity line. */
  async function seen(id: string): Promise<void> {
    await db.update(jobs).set({ seenAt: new Date() }).where(and(eq(jobs.id, id), inArray(jobs.state, ['done', 'failed', 'cancelled'])))
  }

  /** Takes back what a finished job did, and marks it so that it is not taken back twice. */
  async function undo(id: string): Promise<void> {
    const row = await rowOf(id)
    const kind = kindOf(row.kind)
    if (!kind.undo) throw refuse('This cannot be undone from here.', 409)
    if (open(row.state)) throw refuse('It is still running. Stop it first.', 409)
    const { items, out } = keptOf(row)
    await kind.undo(db, items, out)
    await db.update(jobs).set({ seenAt: new Date() }).where(eq(jobs.id, id))
  }

  /** What is waiting or running, and what ended that nobody has seen yet. Oldest first. */
  async function list(): Promise<JobView[]> {
    const rows = await db.select().from(jobs).where(or(inArray(jobs.state, ['queued', 'running']), isNull(jobs.seenAt))).orderBy(asc(jobs.createdAt), asc(jobs.id))
    return rows.map(view)
  }

  async function detail(id: string): Promise<JobDetail> {
    const row = await rowOf(id)
    return { ...view(row), out: keptOf(row).out }
  }

  /** For work that runs somewhere else in this server, such as a chat reply: its end is written here so that it shows with the rest. */
  async function settle(id: string, state: 'done' | 'failed' | 'cancelled', message?: string, isSeen = false): Promise<void> {
    await finish(id, state, state === 'failed' ? { class: 'failed', message: message ?? UNKNOWN } : undefined, isSeen)
  }

  async function forget(now: Date): Promise<number> {
    return (await db.delete(jobs).where(lt(jobs.finishedAt, new Date(now.getTime() - KEPT_DAYS * 86_400_000))).returning({ id: jobs.id })).length
  }

  /** For tests, and for a server that is closing: resolves once nothing is running and nothing waits. */
  async function idle(): Promise<void> {
    for (;;) {
      if (busy.size) await new Promise<void>(resolve => waiters.push(resolve))
      const [waiting] = halted ? [] : await db.select({ id: jobs.id }).from(jobs).where(and(eq(jobs.state, 'queued'), inArray(jobs.kind, Object.keys(kinds) as JobKind[]))).limit(1)
      if (!waiting && !busy.size) return
      if (waiting) kick()
    }
  }

  /** The server is stopping. Nothing more is started or written, exactly as if it had crashed. */
  const halt = (): void => { halted = true }

  return { add, cancel, retry, seen, undo, list, detail, settle, recover, kick, idle, halt, forget }
}
export type Jobs = ReturnType<typeof createJobs>
