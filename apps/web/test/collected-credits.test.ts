import { randomUUID } from 'node:crypto'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '../db/client'
import { documents, incomeEvents, incomeSources, mailboxes, mailFinds, mailRelooks, mailSkips, transfers } from '../db/schema'
import { dropCollectedCredits } from '../server/services/collected-credits'
import { listFinds } from '../server/services/mailboxes'
import { addTaxpayer } from '../server/services/people'
import { encryptText } from '../server/utils/encryption'
import { emptyTables, RM, testDb } from './db'

const KEY = 'a-test-key-that-is-long-enough-for-this'
type Status = 'waiting' | 'reading' | 'kept' | 'dismissed'

describe('money received that the mailbox checks collected', () => {
  let db: Db
  let me: string
  let box: string
  let n = 0
  beforeAll(async () => { db = await testDb() })
  beforeEach(async () => {
    await emptyTables(db)
    me = (await addTaxpayer(db, { name: 'Aina', birthDate: null, gender: null })).id
    box = randomUUID()
    await db.insert(mailboxes).values({ id: box, personId: me, address: 'me@example.org', host: 'mail.example.org', encryptedPassword: 'x', since: '2026-01-01' })
    // What upgrading to the release that collected it left behind: one year gone through again, one still queued.
    await db.insert(mailRelooks).values([{ mailboxId: box, year: 2026, doneAt: new Date() }, { mailboxId: box, year: 2025 }])
  })

  async function find(what: string, status: Status = 'waiting', documentIds: string[] = []): Promise<string> {
    const summary = { folder: 'INBOX', uid: ++n, uidValidity: '1', messageId: `<${n}@example.com>`, from: 'Example Bank <no-reply@bank.example>', subject: `Notice ${n}`, what, vendor: 'CONTOSO SDN BHD', totalSen: RM(464), reliefCode: null, files: 1, locked: false }
    const [row] = await db.insert(mailFinds).values({ mailboxId: box, personId: me, messageKey: `key-${n}`, sentOn: '2026-11-26', status, handledAt: status === 'waiting' ? null : new Date(), documentIds, content: encryptText(JSON.stringify(summary), KEY) }).returning({ id: mailFinds.id })
    return row!.id
  }
  async function transfer(what: 'side' | 'job' | 'none' | null, sourceId: string | null = null): Promise<string> {
    const id = randomUUID()
    await db.insert(documents).values({ id, personId: me, year: 2026, sha256: id, mime: 'application/pdf', sizeBytes: 1, fileName: 'Credit advice.pdf', kind: 'transfer', vendor: 'CONTOSO SDN BHD', documentDate: '2026-11-26', totalSen: RM(464) })
    await db.insert(transfers).values({ documentId: id, reference: null, accountLast4: '0123', what, sourceId, decidedAt: what ? new Date() : null })
    return id
  }
  const everything = async () => ({
    finds: (await db.select().from(mailFinds)).map(f => `${f.id} ${f.status} ${f.documentIds.join(',')} ${f.content}`).sort(),
    documents: (await db.select().from(documents)).map(d => `${d.id} ${d.kind} ${d.binnedAt}`).sort(),
    transfers: (await db.select().from(transfers)).map(t => `${t.documentId} ${t.what} ${t.sourceId}`).sort(),
    events: (await db.select().from(incomeEvents)).map(e => `${e.id} ${e.documentId} ${e.amountSen}`).sort(),
    skips: await db.select().from(mailSkips),
    relooks: await db.select().from(mailRelooks),
  })

  it('takes off the list what is still waiting, and nothing else', async () => {
    const [source] = await db.insert(incomeSources).values({ personId: me, kind: 'side', name: 'Contoso', startDate: '2026-01-01' }).returning({ id: incomeSources.id })
    const [waitingA, waitingB] = [await find('credit'), await find('credit')]
    const others = [await find('pay'), await find('receipt'), await find('tax'), await find('insurance'), await find('donation')]
    const keptDoc = await transfer(null)
    const sorted = [await transfer('side', source!.id), await transfer('job', source!.id), await transfer('none')]
    await db.insert(incomeEvents).values({ sourceId: source!.id, kind: 'paid', date: '2026-11-26', amountSen: RM(464), documentId: sorted[0] })
    const decided = [await find('credit', 'kept', [keptDoc]), await find('credit', 'reading', [sorted[0]!]), await find('credit', 'dismissed'), await find('receipt', 'dismissed')]
    // A notice that was dealt with long ago has had its summary emptied.
    const [old] = await db.insert(mailFinds).values({ mailboxId: box, personId: me, messageKey: 'old', sentOn: '2026-01-05', status: 'kept', handledAt: new Date(), content: null }).returning({ id: mailFinds.id })
    const before = await everything()

    expect(await dropCollectedCredits(db, KEY)).toBe(2)

    const after = await everything()
    expect((await db.select({ id: mailFinds.id }).from(mailFinds)).map(f => f.id).sort()).toEqual([...others, ...decided, old!.id].sort())
    expect(after.finds).toEqual(before.finds.filter(f => !f.startsWith(waitingA) && !f.startsWith(waitingB)))
    expect(after.documents).toEqual(before.documents)
    expect(after.documents).toHaveLength(4)
    expect(after.transfers).toEqual(before.transfers)
    expect(after.events).toEqual(before.events)
    // Nobody set these aside, so no sender is skipped because of it.
    expect(after.skips).toEqual([])
    // The re-checks, run or not, are gone.
    expect(after.relooks).toEqual([])
    const { waiting, aside } = await listFinds(db, KEY, me)
    expect(waiting.map(f => f.what).sort()).toEqual(['donation', 'insurance', 'pay', 'receipt', 'tax'])
    expect(aside.map(f => f.what).sort()).toEqual(['credit', 'receipt'])
  })

  it('changes nothing when it runs again, and leaves a notice that was looked up afterwards', async () => {
    await find('credit')
    await find('pay')
    expect(await dropCollectedCredits(db, KEY)).toBe(1)
    const lookedUp = await find('credit')
    const before = await everything()
    expect(await dropCollectedCredits(db, KEY)).toBe(0)
    expect(await dropCollectedCredits(db, KEY)).toBe(0)
    expect(await everything()).toEqual(before)
    expect((await listFinds(db, KEY, me)).waiting.map(f => f.id)).toContain(lookedUp)
  })

  it('does nothing where money received was never collected', async () => {
    await db.delete(mailRelooks)
    await find('credit')
    expect(await dropCollectedCredits(db, KEY)).toBe(0)
    expect(await db.select().from(mailFinds)).toHaveLength(1)
  })

  it('removes nothing when a summary cannot be opened, and tries again later', async () => {
    await find('credit')
    await find('pay')
    await expect(dropCollectedCredits(db, 'another-key-that-is-long-enough-as-well')).rejects.toThrow()
    expect(await db.select().from(mailFinds)).toHaveLength(2)
    expect(await db.select().from(mailRelooks)).toHaveLength(2)
    expect(await dropCollectedCredits(db, KEY)).toBe(1)
  })
})
