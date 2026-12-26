import { and, asc, eq } from 'drizzle-orm'
import type { Db } from '../../db/client'
import { filings } from '../../db/schema'
import { refuse, type Tx } from './common'
import { rulesOrRefuse } from './rules'

/** What is left between someone and LHDN for a year they filed. */
export interface Owed {
  year: number
  version: number
  /** To pay, or to get back when negative. */
  sen: number
  due: string
  form: 'B' | 'BE'
}

type Filing = typeof filings.$inferSelect

/** The latest filing's balance, less what already moved after earlier versions of it. */
function left(versions: Filing[]): number | null {
  const last = versions.at(-1)?.snapshot
  if (!last?.assessment || last.deductedSen === undefined || last.deductedSen === null) return null
  return last.assessment.taxSen - last.deductedSen - versions.reduce((n, v) => n + (v.settledSen ?? 0), 0)
}

export async function owedBy(db: Tx, personId: string): Promise<Owed[]> {
  const rows = await db.select().from(filings).where(eq(filings.personId, personId)).orderBy(asc(filings.year), asc(filings.version))
  const owed: Owed[] = []
  for (const [year, versions] of Map.groupBy(rows, r => r.year)) {
    const sen = left(versions)
    const last = versions.at(-1)
    if (!sen || !last) continue
    const form = last.snapshot.form ?? 'BE'
    owed.push({ year, version: last.version, sen, form, due: (await rulesOrRefuse(db, year)).filing[form].due })
  }
  return owed
}

/** Records that the money moved, or takes that back. Saying it twice changes nothing. */
export async function settle(db: Db, { personId, year, version, settled }: { personId: string, year: number, version: number, settled: boolean }): Promise<void> {
  await db.transaction(async (tx) => {
    const versions = await tx.select().from(filings).where(and(eq(filings.personId, personId), eq(filings.year, year))).orderBy(asc(filings.version)).for('update')
    const last = versions.at(-1)
    if (!last || last.version !== version) throw refuse('This year was filed again. Check the new figures first.')
    if (settled === (last.settledSen !== null)) return
    await tx.update(filings).set({ settledSen: settled ? left(versions) : null })
      .where(and(eq(filings.personId, personId), eq(filings.year, year), eq(filings.version, version)))
  })
}
