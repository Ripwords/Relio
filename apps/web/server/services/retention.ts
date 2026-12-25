import { and, asc, count, eq, isNull, max } from 'drizzle-orm'
import type { Db } from '../../db/client'
import { documents, filings, holds, people, retentionReviews } from '../../db/schema'
import { found, yearOf } from './common'

export const KEEP_YEARS = 7

export interface YearRetention {
  personId: string
  year: number
  count: number
  filedOn: string | null
  /** Null while the year is unfiled or held: there is no date after which deleting is suggested. */
  keepUntil: string | null
  holds: { id: string, reason: 'audit' | 'property' | 'other', note: string | null }[]
}

export async function retentionOf(db: Db, personId?: string): Promise<YearRetention[]> {
  const kept = await db.select({ personId: documents.personId, year: documents.year, count: count() }).from(documents)
    .where(and(isNull(documents.binnedAt), personId ? eq(documents.personId, personId) : undefined))
    .groupBy(documents.personId, documents.year).orderBy(asc(documents.year), asc(documents.personId))
  const filed = await db.select({ personId: filings.personId, year: filings.year, filedOn: max(filings.filedOn) }).from(filings)
    .groupBy(filings.personId, filings.year)
  const open = await db.select().from(holds).where(isNull(holds.releasedAt)).orderBy(asc(holds.createdAt))
  return kept.map((k) => {
    const mine = <T extends { personId: string, year: number }>(r: T): boolean => r.personId === k.personId && r.year === k.year
    const filedOn = filed.find(mine)?.filedOn ?? null
    const held = open.filter(mine).map(({ id, reason, note }) => ({ id, reason, note }))
    return { ...k, filedOn, holds: held, keepUntil: filedOn && !held.length ? `${yearOf(filedOn) + KEEP_YEARS}-12-31` : null }
  })
}

export async function addHold(db: Db, input: { personId: string, year: number, reason: 'audit' | 'property' | 'other', note: string | null }) {
  const [row] = await db.insert(holds).values(input).returning()
  return found(row, 'hold')
}

export async function releaseHold(db: Db, id: string): Promise<void> {
  await db.update(holds).set({ releasedAt: new Date() }).where(eq(holds.id, id))
}

export interface Review { count: number, groups: { personId: string, name: string, year: number, count: number }[] }

/** Documents past their keep date. Asked at most once in a calendar year. */
export async function reviewDue(db: Db, today: string): Promise<Review | null> {
  const [answered] = await db.select().from(retentionReviews).where(eq(retentionReviews.askedIn, yearOf(today)))
  if (answered) return null
  const past = (await retentionOf(db)).filter(r => r.keepUntil !== null && r.keepUntil < today)
  if (!past.length) return null
  const names = new Map((await db.select({ id: people.id, name: people.name }).from(people)).map(p => [p.id, p.name]))
  return {
    count: past.reduce((n, r) => n + r.count, 0),
    groups: past.map(r => ({ personId: r.personId, name: names.get(r.personId) ?? '', year: r.year, count: r.count })),
  }
}

export async function answerReview(db: Db, answer: 'keep' | 'binned', today: string): Promise<void> {
  const due = await reviewDue(db, today)
  if (!due) return
  await db.transaction(async (tx) => {
    await tx.insert(retentionReviews).values({ askedIn: yearOf(today), answer })
    if (answer === 'keep') return
    for (const g of due.groups) {
      await tx.update(documents).set({ binnedAt: new Date() })
        .where(and(eq(documents.personId, g.personId), eq(documents.year, g.year), isNull(documents.binnedAt)))
    }
  })
}
