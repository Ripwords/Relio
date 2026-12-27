import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { asc, eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '../db/client'
import { claims, documents, jobs as jobRows, mailFinds, mailYears } from '../db/schema'
import { ReadingFailed, type ServiceModel } from '../server/lib/ai-service'
import type { AskModel } from '../server/lib/ask-model'
import type { Vault } from '../server/services/documents'
import { jobKinds, type JobDeps, type KeepInput, type LookThroughInput, type ReadInput, type ReadOut } from '../server/services/job-kinds'
import { createJobs, JobFailed, type JobKindOf, type Jobs } from '../server/services/jobs'
import { addMailbox, checkMailbox, lookThroughYear } from '../server/services/mailboxes'
import { addTaxpayer } from '../server/services/people'
import { addDocument } from '../server/services/reading'
import { decryptText } from '../server/utils/encryption'
import { emptyTables, testDb } from './db'
import { FakeMail, pdf } from './fake-mail'

const TODAY = '2026-12-26'
const KEY = 'a-test-key-that-is-long-enough-for-this'
const service: ServiceModel = { kind: 'other', address: 'https://ai.example.com/v1', key: 'sk-very-secret', model: 'some-model', readsPhotos: true }

describe('work that goes on after the request', () => {
  let db: Db
  beforeAll(async () => { db = await testDb() })
  beforeEach(() => emptyTables(db))

  /** Does `n` things one after another. Each is done first and written down after, as real work is. */
  interface Steps { n: number, failAt?: number }
  let effects: number[]
  let before: (i: number, jobs: Jobs) => Promise<void> | void
  const steps = (jobs: () => Jobs, onRestart: 'resume' | 'fail' = 'resume'): JobKindOf<Steps, { i: number, ok: boolean }, { sum: number }> => ({
    lane: 'steps', onRestart, canStop: true,
    run: async (job) => {
      for (let i = job.items.length; i < job.input.n; i++) {
        if (await job.stopping()) break
        await before(i, jobs())
        if (i === job.input.failAt) {
          await job.record({ i, ok: false }, { done: i + 1, total: job.input.n })
          continue
        }
        effects.push(i)
        await job.record({ i, ok: true }, { done: i + 1, total: job.input.n })
      }
      return { sum: job.items.filter(item => item.ok).length }
    },
    about: ({ n }, items) => ({ kind: 'search-mail', months: null, hits: n - items.length }),
  })
  /** A server: its own worker over the same database. */
  const server = (onRestart: 'resume' | 'fail' = 'resume'): Jobs => {
    const made: Jobs = createJobs(db, KEY, { 'search-mail': steps(() => made, onRestart) })
    return made
  }
  const row = async (id: string) => (await db.select().from(jobRows).where(eq(jobRows.id, id)))[0]!

  beforeEach(() => {
    effects = []
    before = () => {}
  })

  it('answers at once, and finishes with nobody waiting for it', async () => {
    const jobs = server()
    let release = (): void => {}
    const gate = new Promise<void>((resolve) => { release = resolve })
    before = () => gate
    const asked = await jobs.add('search-mail', null, { n: 3 })
    // The request has ended here: the work has not.
    expect(asked).toMatchObject({ fresh: true, done: 0 })
    expect(['queued', 'running']).toContain(asked.state)
    expect(effects).toEqual([])
    release()
    await jobs.idle()
    expect(effects).toEqual([0, 1, 2])
    expect(await jobs.detail(asked.id)).toMatchObject({ state: 'done', done: 3, total: 3, out: { sum: 3 }, error: null })
  })

  it('does the work once when the button is pressed twice', async () => {
    const jobs = server()
    const [first, second] = await Promise.all([jobs.add('search-mail', null, { n: 4 }), jobs.add('search-mail', null, { n: 4 })])
    expect(second.id).toBe(first.id)
    expect([first.fresh, second.fresh].sort()).toEqual([false, true])
    const third = await jobs.add('search-mail', null, { n: 4 })
    expect(third.id).toBe(first.id)
    await jobs.idle()
    expect(effects).toEqual([0, 1, 2, 3])
    expect(await db.select().from(jobRows)).toHaveLength(1)
    // Once it has ended, the same press is a new one.
    expect((await jobs.add('search-mail', null, { n: 4 })).id).not.toBe(first.id)
    await jobs.idle()
  })

  it('counts each item as it ends, and keeps what was asked for and what it came to unreadable in the database', async () => {
    const jobs = server()
    const seen: number[] = []
    let id = ''
    before = async () => { seen.push((await row(id)).done) }
    id = (await jobs.add('search-mail', null, { n: 3 }, { total: 3 })).id
    await jobs.idle()
    expect(seen).toEqual([0, 1, 2])
    const kept = await row(id)
    expect(kept).toMatchObject({ done: 3, total: 3, state: 'done' })
    expect(kept.input).not.toContain('"n"')
    expect(JSON.parse(decryptText(kept.input, KEY))).toEqual({ n: 3 })
    expect(JSON.parse(decryptText(kept.result!, KEY))).toMatchObject({ items: [{ i: 0 }, { i: 1 }, { i: 2 }], out: { sum: 3 } })
  })

  it('goes on after the last finished item when the server stops part way, and does none twice', async () => {
    const first = server()
    // The server goes down while it is on the third item: that one was done, and never written down.
    before = (i, jobs) => { if (i === 2) jobs.halt() }
    const { id } = await first.add('search-mail', null, { n: 5 })
    await first.idle()
    expect(await row(id)).toMatchObject({ state: 'running', done: 2 })
    expect(effects).toEqual([0, 1, 2])

    before = () => {}
    const second = server()
    expect(await second.recover()).toEqual({ resumed: 1, failed: 0 })
    await second.idle()
    // The item in flight is done again, which is why each item must be safe to do twice. The two before it are not.
    expect(effects).toEqual([0, 1, 2, 2, 3, 4])
    expect(await second.detail(id)).toMatchObject({ state: 'done', done: 5, out: { sum: 5 } })
  })

  it('ends one that cannot go on with Try again, which goes on from where it stopped', async () => {
    const first = server('fail')
    before = (i, jobs) => { if (i === 1) jobs.halt() }
    const { id } = await first.add('search-mail', null, { n: 3 })
    await first.idle()
    before = () => {}
    const second = server('fail')
    expect(await second.recover()).toEqual({ resumed: 0, failed: 1 })
    expect(await second.detail(id)).toMatchObject({ state: 'failed', error: { class: 'restarted' }, done: 1 })
    expect((await second.list()).map(j => j.id)).toEqual([id])
    expect(await second.retry(id)).toMatchObject({ state: 'queued', error: null })
    await second.idle()
    expect(await second.detail(id)).toMatchObject({ state: 'done', done: 3 })
    expect(effects).toEqual([0, 1, 1, 2])
  })

  it('gives up on one the server keeps stopping on', async () => {
    let { id } = { id: '' }
    for (let start = 0; start < 3; start++) {
      const jobs = server()
      before = (_i, own) => own.halt()
      if (!start) id = (await jobs.add('search-mail', null, { n: 2 })).id
      else await jobs.recover()
      await jobs.idle()
    }
    const last = server()
    expect(await last.recover()).toEqual({ resumed: 0, failed: 1 })
    expect(await row(id)).toMatchObject({ state: 'failed', attempts: 3 })
  })

  it('stops after the item it is on', async () => {
    const jobs = server()
    let id = ''
    before = async (i) => { if (i === 1) expect(await jobs.cancel(id)).toMatchObject({ stopping: true, state: 'running' }) }
    id = (await jobs.add('search-mail', null, { n: 6 })).id
    await jobs.idle()
    // The second was already begun when Stop was pressed, so it was finished. The third was never begun.
    expect(effects).toEqual([0, 1])
    expect(await jobs.detail(id)).toMatchObject({ state: 'cancelled', done: 2, stopping: false })
  })

  it('takes one that has not begun out of the line', async () => {
    const jobs = server()
    let release = (): void => {}
    before = () => new Promise<void>((resolve) => { release = resolve })
    const first = await jobs.add('search-mail', null, { n: 1 })
    const second = await jobs.add('search-mail', null, { n: 2 })
    expect(await jobs.cancel(second.id)).toMatchObject({ state: 'cancelled' })
    before = () => {}
    release()
    await jobs.idle()
    expect(effects).toEqual([0])
    expect((await jobs.detail(first.id)).state).toBe('done')
    // Nobody has to be told about one they stopped before it began.
    expect((await jobs.list()).map(j => j.id)).toEqual([first.id])
  })

  it('keeps the other items when one fails, and says why in its own words', async () => {
    const jobs = server()
    const { id } = await jobs.add('search-mail', null, { n: 4, failAt: 1 })
    await jobs.idle()
    expect(effects).toEqual([0, 2, 3])
    expect(await jobs.detail(id)).toMatchObject({ state: 'done', out: { sum: 3 } })

    // A job that fails as a whole says what Relio wrote for it, and never what an error happened to hold.
    before = () => { throw new Error('select * from secrets where name = Aida') }
    const broken = await jobs.add('search-mail', null, { n: 2 })
    await jobs.idle()
    before = () => { throw new JobFailed('ai-off', 'AI reading is off. Turn it on in Settings.') }
    const refused = await jobs.add('search-mail', null, { n: 3 })
    await jobs.idle()
    expect((await jobs.detail(broken.id)).error).toEqual({ class: 'Error', message: 'Something went wrong. Try again.' })
    expect(await jobs.detail(refused.id)).toMatchObject({ state: 'failed', error: { class: 'ai-off', message: 'AI reading is off. Turn it on in Settings.' } })
  })

  it('runs one at a time, in the order asked', async () => {
    const jobs = server()
    const order: string[] = []
    let now = ''
    before = () => { order.push(now) }
    const ids = [(await jobs.add('search-mail', null, { n: 2 })).id, (await jobs.add('search-mail', null, { n: 3 })).id]
    const original = before
    before = async (i, own) => {
      now = (await db.select().from(jobRows).where(eq(jobRows.state, 'running')))[0]?.id ?? ''
      await original(i, own)
    }
    await jobs.idle()
    expect(order).toEqual([ids[0], ids[0], ids[1], ids[1], ids[1]])
  })

  it('stays in view until it is seen, then forgets it after a month', async () => {
    const jobs = server()
    const { id } = await jobs.add('search-mail', null, { n: 1 })
    await jobs.idle()
    expect((await jobs.list()).map(j => [j.id, j.state])).toEqual([[id, 'done']])
    await jobs.seen(id)
    expect(await jobs.list()).toEqual([])
    expect(await jobs.forget(new Date(Date.now() + 29 * 86_400_000))).toBe(0)
    expect(await jobs.forget(new Date(Date.now() + 31 * 86_400_000))).toBe(1)
  })
})

describe('the work itself', () => {
  let db: Db
  let vault: Vault
  let me: string
  let box: string
  let mail: FakeMail
  let reads: boolean
  let ask: AskModel
  let asked: number

  const answer = { kind: 'receipt', vendor: 'Sentosa Dental', date: '2026-04-03', total: '250.00', currency: 'MYR', reliefCode: 'MEDICAL_DENTAL', premiums: [], pay: null } as const
  const deps = (): JobDeps => ({
    vault, withMail: mail.with, today: () => TODAY, wait: async () => {},
    service: async () => reads ? service : null, ask: () => q => ask(q), judge: () => async () => ({ what: 'receipt', vendor: null, totalSen: null, reliefCode: null }),
    proposals: () => async () => [], authorize: async () => {}, backupRun: async () => {}, backupTest: async () => null,
  })
  const server = (): Jobs => createJobs(db, KEY, jobKinds(db, deps()))
  it('keeps provider codes out of the activity line and delegates sign-in to the worker', async () => {
    let authorized = false
    const worker = createJobs(db, KEY, jobKinds(db, { ...deps(), authorize: async ({ input }) => {
      authorized = input.provider === 'dropbox' && input.code === 'single-use'
    } }))
    const job = await worker.add('backup-connect', null, { provider: 'dropbox', code: 'single-use' })
    await worker.idle()
    expect(authorized).toBe(true)
    expect((await worker.detail(job.id)).about).toEqual({ kind: 'backup-connect', provider: 'dropbox' })
  })

  it('keeps the connection job visible through the first copy and reports a failed copy', async () => {
    let count = 0
    const worker = createJobs(db, KEY, jobKinds(db, { ...deps(),
      backupTest: async () => ++count === 1 ? { state: 'copying' } : { state: 'copyFailed', problem: 'full' },
    }))
    const test = await worker.add('backup-test', null, {})
    await worker.idle()
    expect((await worker.detail(test.id))).toMatchObject({ stage: 'copy', about: { ok: false, problem: 'full' } })
  })

  it('runs backups and read tests in the backup lane and reports refusal as a failure', async () => {
    const calls: string[] = []
    const worker = createJobs(db, KEY, jobKinds(db, { ...deps(), backupRun: async mode => {
      calls.push(mode)
      if (mode === 'read') throw new JobFailed('busy', 'Try again after the backup.')
    } }))
    const backup = await worker.add('backup-run', null, { mode: 'backup' })
    const test = await worker.add('backup-run', null, { mode: 'read' })
    await worker.idle()
    expect(calls).toEqual(['backup', 'read'])
    expect(await worker.detail(backup.id)).toMatchObject({ state: 'done', about: { kind: 'backup-run', mode: 'backup' } })
    expect(await worker.detail(test.id)).toMatchObject({ state: 'failed', error: { class: 'busy' } })
  })

  const file = (n: number) => ({ name: `receipt-${n}.pdf`, bytes: pdf(`Receipt number ${n}. Total RM ${n}0.00`) })
  /** Five emails that look like receipts, each with its own PDF, found by a check and waiting to be decided. */
  async function waiting(count = 5): Promise<string[]> {
    for (let n = 1; n <= count; n++) mail.folders.INBOX!.mail.push({ subject: `Your order ${n} is confirmed`, file: file(n) })
    await checkMailbox(db, KEY, box, { withMail: mail.with, judge: null, today: TODAY })
    return (await db.select().from(mailFinds).orderBy(asc(mailFinds.sentOn), asc(mailFinds.createdAt), asc(mailFinds.id))).map(f => f.id)
  }
  const keep = (jobs: Jobs, ids: string[]) => {
    const input: KeepInput = { ids, thisYear: 2026 }
    return jobs.add('keep-emails', me, input, { total: ids.length })
  }
  const finds = () => db.select().from(mailFinds)
  const live = async () => (await db.select().from(documents)).filter(d => d.binnedAt === null)
  /** What the email with this number in its subject is fetched by. */
  const mailId = (n: number): string => `<Your order ${n} is confirmed@example.com>`
  /** Runs `then` when that email is fetched to be kept, once. */
  function onFetch(n: number, then: () => void): void {
    const open = mail.reader.openById
    let did = false
    mail.reader.openById = async (id) => {
      if (id === mailId(n) && !did) {
        did = true
        then()
      }
      return open(id)
    }
  }

  beforeAll(async () => {
    db = await testDb()
    vault = { dir: await mkdtemp(join(tmpdir(), 'relio-jobs-')), key: KEY }
  })
  afterAll(() => rm(vault.dir, { recursive: true, force: true }))
  beforeEach(async () => {
    await emptyTables(db)
    mail = new FakeMail()
    reads = false
    asked = 0
    ask = async () => ({ ...answer, total: `${100 + ++asked}.00` })
    me = (await addTaxpayer(db, { name: 'Aida', birthDate: null, gender: null })).id
    box = await addMailbox(db, KEY, { personId: me, address: 'me@example.org', host: 'mail.example.org', password: 'secret-pass' }, mail.with, TODAY)
  })

  describe('keeping emails', () => {
    it('keeps each one, counting as it goes, with one sign-in, and Undo takes them all back', async () => {
      const ids = await waiting()
      const jobs = server()
      const signIns = mail.signIns
      const job = await keep(jobs, ids)
      await jobs.idle()
      expect(mail.signIns).toBe(signIns + 1)
      expect(await jobs.detail(job.id)).toMatchObject({ state: 'done', stage: 'keep', done: 5, total: 5, about: { kind: 'keep-emails', asked: 5, kept: 5, failed: 0, gone: 0, years: [2026, 2026, 2026, 2026, 2026], thisYear: 2026 } })
      expect(await live()).toHaveLength(5)
      expect((await finds()).every(f => f.status === 'kept' && f.documentIds.length === 1)).toBe(true)

      await jobs.undo(job.id)
      expect(await live()).toHaveLength(0)
      expect((await finds()).every(f => f.status === 'waiting')).toBe(true)
      expect(await jobs.list()).toEqual([])
    })

    it('keeps them once when the button is pressed twice', async () => {
      const ids = await waiting()
      const jobs = server()
      const [a, b] = await Promise.all([keep(jobs, ids), keep(jobs, ids)])
      expect(b.id).toBe(a.id)
      await jobs.idle()
      // Pressed again after it ended: every email is already kept, so nothing is added.
      const again = await keep(jobs, ids)
      await jobs.idle()
      expect(await db.select().from(documents)).toHaveLength(5)
      expect((await jobs.detail(again.id)).about).toMatchObject({ kept: 0, failed: 0 })
    })

    it('adds no document twice when the server stops right after an email was kept', async () => {
      const ids = await waiting()
      const first = server()
      // Down while the third is being kept: its file is saved and the email marked as kept, and none of that is written to the job.
      onFetch(3, () => first.halt())
      const job = await keep(first, ids)
      await first.idle()
      expect((await db.select().from(jobRows))[0]).toMatchObject({ state: 'running', done: 2 })
      expect((await finds()).filter(f => f.status === 'kept')).toHaveLength(3)

      const second = server()
      await second.recover()
      await second.idle()
      expect(await second.detail(job.id)).toMatchObject({ state: 'done', done: 5, about: { kept: 5, failed: 0 } })
      expect(await db.select().from(documents)).toHaveLength(5)
      expect((await finds()).every(f => f.status === 'kept' && f.documentIds.length === 1)).toBe(true)
      // Undo reaches the one that was kept and never written down, too.
      await second.undo(job.id)
      expect(await live()).toHaveLength(0)
    })

    it('takes a file as its own when the server stopped between saving it and marking the email, but not one that was in Records before', async () => {
      const ids = await waiting()
      // The file of the fourth email was added by hand, long before.
      const { name, bytes } = file(4)
      const older = await addDocument(db, vault, { personId: me, year: 2026, fileName: name, bytes }, TODAY)
      const first = server()
      onFetch(3, () => {
        first.halt()
        throw new Error('the power went')
      })
      const job = await keep(first, ids)
      await first.idle()
      // What the cut-off keeping had already done: the third email's file is saved, and the email still waits.
      const third = file(3)
      const half = await addDocument(db, vault, { personId: me, year: 2026, fileName: third.name, bytes: third.bytes }, TODAY)
      expect((await finds()).find(f => f.id === ids[2])?.status).toBe('waiting')

      const second = server()
      await second.recover()
      await second.idle()
      expect((await second.detail(job.id)).about).toMatchObject({ kept: 5 })
      expect(await db.select().from(documents)).toHaveLength(5)
      const all = await finds()
      expect(all.find(f => f.id === ids[2])?.documentIds).toEqual([half.id])
      expect(all.find(f => f.id === ids[3])?.documentIds).toEqual([])
      await second.undo(job.id)
      // What was there before the keeping stays.
      expect((await live()).map(d => d.id)).toEqual([older.id])
    })

    it('reads each kept file once, and suggests no claim twice when the server stops during a reading', async () => {
      reads = true
      const ids = await waiting()
      const first = server()
      const plain = ask
      // Down while the second file is being read: its claim is suggested, and the reading is never written down.
      ask = async (q) => {
        const said = await plain(q)
        if (asked === 2) first.halt()
        return said
      }
      const job = await keep(first, ids)
      await first.idle()
      expect((await db.select().from(jobRows))[0]).toMatchObject({ state: 'running', stage: 'read', done: 1 })
      expect(await db.select().from(claims)).toHaveLength(2)

      ask = plain
      const second = server()
      await second.recover()
      await second.idle()
      expect(await second.detail(job.id)).toMatchObject({ state: 'done', stage: 'read', done: 5, total: 5, about: { kept: 5, unread: 0 } })
      expect(await db.select().from(documents)).toHaveLength(5)
      const suggested = await db.select().from(claims)
      expect(suggested).toHaveLength(5)
      expect(new Set(suggested.map(c => c.id)).size).toBe(5)
      expect((await finds()).every(f => f.status === 'kept')).toBe(true)
    })

    it('keeps the others when one cannot be fetched, and says which and why', async () => {
      const ids = await waiting()
      const jobs = server()
      onFetch(2, () => { throw new Error('socket hang up at 10.0.0.7') })
      const job = await keep(jobs, ids)
      await jobs.idle()
      const done = await jobs.detail(job.id)
      expect(done).toMatchObject({ state: 'done', done: 5, about: { kept: 4, failed: 1, reason: 'Relio could not keep this one. It is still on your list.' } })
      expect(JSON.stringify(done)).not.toContain('10.0.0.7')
      expect((await finds()).filter(f => f.status === 'waiting').map(f => f.id)).toEqual([ids[1]])
      expect(await live()).toHaveLength(4)
    })

    it('leaves every email on the list when the mailbox cannot be reached, and says so', async () => {
      const ids = await waiting(3)
      mail.fails = 'unreachable'
      const jobs = server()
      const job = await keep(jobs, ids)
      await jobs.idle()
      expect(await jobs.detail(job.id)).toMatchObject({ state: 'done', about: { kept: 0, failed: 3, reason: 'The mail server could not be reached. Check its name and try again.' } })
      expect((await finds()).every(f => f.status === 'waiting')).toBe(true)
    })

    it('stops after the email it is on, and leaves the rest on the list', async () => {
      const ids = await waiting()
      const jobs = server()
      let job = { id: '' }
      onFetch(2, () => { void jobs.cancel(job.id) })
      job = await keep(jobs, ids)
      await jobs.idle()
      expect(await jobs.detail(job.id)).toMatchObject({ state: 'cancelled', about: { kept: 2 } })
      expect((await finds()).filter(f => f.status === 'waiting')).toHaveLength(3)
      expect(await live()).toHaveLength(2)
    })

    it('leaves the files unread when the reading is stopped, so the hourly check does not send them after all', async () => {
      reads = true
      const ids = await waiting(4)
      const jobs = server()
      let job = { id: '' }
      const plain = ask
      ask = async (q) => {
        if (asked === 0) await jobs.cancel(job.id)
        return plain(q)
      }
      job = await keep(jobs, ids)
      await jobs.idle()
      expect(await jobs.detail(job.id)).toMatchObject({ state: 'cancelled', stage: 'read', about: { kept: 4 } })
      expect(asked).toBe(1)
      expect((await finds()).every(f => f.status === 'kept')).toBe(true)
    })
  })

  describe('reading documents', () => {
    const added = async (count: number): Promise<string[]> => {
      const ids: string[] = []
      for (let n = 1; n <= count; n++) ids.push((await addDocument(db, vault, { personId: me, year: 2026, fileName: `scan-${n}.pdf`, bytes: pdf(`Dental receipt ${n}. Total RM ${n}5.00`) }, TODAY)).id)
      return ids
    }
    const read = (jobs: Jobs, ids: string[], what: ReadInput['what'] = 'documents') => {
      const input: ReadInput = { what, ids }
      return jobs.add('read-documents', me, input, { total: ids.length })
    }
    beforeEach(() => { reads = true })

    it('reads each one, and one that fails is counted with its reason while the rest are read', async () => {
      const ids = await added(4)
      const jobs = server()
      const plain = ask
      ask = async (q) => {
        if (asked === 1) {
          asked++
          throw new ReadingFailed('unreadable')
        }
        return plain(q)
      }
      const job = await read(jobs, ids)
      await jobs.idle()
      const done = await jobs.detail(job.id)
      expect(done).toMatchObject({ state: 'done', done: 4, total: 4, about: { kind: 'read-documents', asked: 4, tally: { read: 3, failed: 1, left: 0, claims: 3 }, problems: { unreadable: 1 } } })
      expect(await db.select().from(claims)).toHaveLength(3)
    })

    it('goes on after a restart without suggesting a claim twice', async () => {
      const ids = await added(4)
      const first = server()
      const plain = ask
      ask = async (q) => {
        const said = await plain(q)
        if (asked === 2) first.halt()
        return said
      }
      const job = await read(first, ids)
      await first.idle()
      expect(await db.select().from(claims)).toHaveLength(2)
      ask = plain
      const second = server()
      await second.recover()
      await second.idle()
      expect(await second.detail(job.id)).toMatchObject({ state: 'done', done: 4, about: { tally: { read: 4, left: 0 } } })
      expect(await db.select().from(claims)).toHaveLength(4)
      // The one in flight was sent again, and the two before it were not.
      expect(asked).toBe(5)
    })

    it('stops after the one it is on', async () => {
      const ids = await added(4)
      const jobs = server()
      let job = { id: '' }
      const plain = ask
      ask = async (q) => {
        if (asked === 1) await jobs.cancel(job.id)
        return plain(q)
      }
      job = await read(jobs, ids)
      await jobs.idle()
      expect(await jobs.detail(job.id)).toMatchObject({ state: 'cancelled', done: 2, about: { tally: { read: 2, left: 2 } } })
      expect(asked).toBe(2)
    })

    it('sends no more once the service has failed three times running', async () => {
      const ids = await added(6)
      const jobs = server()
      ask = async () => {
        asked++
        throw new ReadingFailed('busy')
      }
      const job = await read(jobs, ids)
      await jobs.idle()
      const done = await jobs.detail<ReadOut>(job.id)
      expect(done).toMatchObject({ state: 'done', about: { tally: { failed: 3, left: 3 }, problems: { service: 3 } } })
      expect(done.out?.gaveUp).toBeTruthy()
      expect(asked).toBe(3)
    })

    it('fails with the reason when the one document asked for cannot be read', async () => {
      const [id] = await added(1)
      const jobs = server()
      ask = async () => { throw new ReadingFailed('credit') }
      const job = await read(jobs, [id!], 'one')
      await jobs.idle()
      expect(await jobs.detail(job.id)).toMatchObject({ state: 'failed', error: { class: 'ai-credit', message: new ReadingFailed('credit').message } })
      // Try again reads it.
      ask = async () => answer
      await jobs.retry(job.id)
      await jobs.idle()
      expect(await jobs.detail<ReadOut>(job.id)).toMatchObject({ state: 'done', out: { result: { kind: 'receipt', claimIds: [expect.any(String)] } } })
    })

    it('refuses to start when reading is off', async () => {
      reads = false
      const jobs = server()
      const job = await read(jobs, await added(1))
      await jobs.idle()
      expect(await jobs.detail(job.id)).toMatchObject({ state: 'failed', error: { class: 'ai-off' } })
    })
  })

  describe('looking through a year', () => {
    it('goes on after a restart without listing an email twice, and stopping it ends the year', async () => {
      for (let n = 1; n <= 6; n++) mail.folders.INBOX!.mail.push({ subject: `Your order ${n} is confirmed`, date: `2025-0${n}-10` })
      const jobs = server()
      const started = await lookThroughYear(db, 2025, TODAY)
      const input: LookThroughInput = { year: 2025, boxes: started.map(id => ({ id, address: 'me@example.org' })) }
      // Down after the third email was opened.
      const open = mail.reader.open
      let opened = 0
      mail.reader.open = async (path, uid) => {
        if (++opened === 4) {
          jobs.halt()
          throw new Error('the power went')
        }
        return open(path, uid)
      }
      const job = await jobs.add('look-through', null, input)
      await jobs.idle()
      expect(await finds()).toHaveLength(3)

      mail.reader.open = open
      const second = server()
      // A mailbox is left marked as busy by a check that never ended. At start nothing can be running, so the mark goes.
      const { releaseMailboxes } = await import('../server/services/mailboxes')
      await releaseMailboxes(db)
      await second.recover()
      await second.idle()
      expect(await second.detail(job.id)).toMatchObject({ state: 'done', about: { kind: 'look-through', year: 2025, finished: true } })
      expect(await finds()).toHaveLength(6)
      expect(mail.listed.filter(s => s === 'Your order 1 is confirmed')).toHaveLength(1)

      // Another year, stopped part way: what was found stays, and the year is no longer gone through by itself.
      for (let n = 1; n <= 4; n++) mail.folders.INBOX!.mail.push({ subject: `Tax Invoice ${n}`, date: `2024-0${n}-10` })
      const again = await lookThroughYear(db, 2024, TODAY)
      let other = { id: '' }
      opened = 0
      mail.reader.open = async (path, uid) => {
        if (++opened === 2) await second.cancel(other.id)
        return open(path, uid)
      }
      other = await second.add('look-through', null, { year: 2024, boxes: again.map(id => ({ id, address: 'me@example.org' })) } satisfies LookThroughInput)
      await second.idle()
      expect(await second.detail(other.id)).toMatchObject({ state: 'cancelled', about: { finished: false } })
      expect(await finds()).toHaveLength(8)
      expect((await db.select().from(mailYears)).filter(y => y.year === 2024)).toEqual([])
    })
  })
})
