import { and, asc, eq, inArray } from 'drizzle-orm'
import type { Db } from '../../db/client'
import { filings, instalments, people } from '../../db/schema'
import { refuse, type Tx } from './common'
import { deductedFrom, sourcesIn, type SourceInYear } from './income'
import { rulesOrRefuse } from './rules'

/** What is left between someone and LHDN for a year they filed. */
export interface Owed {
  year: number
  version: number
  /** To pay, or to get back when negative. Null until the PCB of every job in `missingPcb` is known. */
  sen: number | null
  due: string
  form: 'B' | 'BE'
  hasInstalments: boolean
  missingPcb: { id: string, name: string, personId: string }[]
}

type Filing = typeof filings.$inferSelect

/** Everyone whose income is on this person's latest return. */
async function onReturn(db: Tx, personId: string, type?: Filing['snapshot']['type']): Promise<string[]> {
  const [person] = type === 'joint' ? await db.select({ spouseId: people.spouseId }).from(people).where(eq(people.id, personId)) : []
  return person?.spouseId ? [personId, person.spouseId] : [personId]
}

interface Balance { sen: number | null, instalmentsSen: number, missingPcb: Owed['missingPcb'] }

/**
 * The latest filing's balance, less instalments and what already moved after earlier versions of it.
 * Instalments are read live, and so is PCB that was missing when the year was filed, so both can be added later.
 */
async function balanceOf(db: Tx, personId: string, year: number, versions: Filing[]): Promise<Balance | null> {
  const last = versions.at(-1)?.snapshot
  // Years filed before Relio kept the deductions say nothing about what is left.
  if (!last?.assessment || last.deductedSen === undefined) return null
  const ids = await onReturn(db, personId, last.type)
  const paid = await db.select().from(instalments).where(and(inArray(instalments.personId, ids), eq(instalments.year, year)))
  const instalmentsSen = paid.reduce((n, r) => n + r.paidSen, 0)
  let deductedSen = last.deductedSen
  const missingPcb: Owed['missingPcb'] = []
  if (deductedSen === null) {
    const sources: SourceInYear[] = []
    for (const id of ids) {
      const own = await sourcesIn(db, id, year)
      sources.push(...own)
      missingPcb.push(...own.filter(s => s.kind === 'job' && s.figures.pcbSen === null).map(s => ({ id: s.id, name: s.name, personId: id })))
    }
    deductedSen = deductedFrom(sources)
  }
  const movedSen = versions.reduce((n, v) => n + (v.settledSen ?? 0), 0)
  return { sen: deductedSen === null ? null : last.assessment.taxSen - deductedSen - instalmentsSen - movedSen, instalmentsSen, missingPcb }
}

export async function owedBy(db: Tx, personId: string): Promise<Owed[]> {
  const rows = await db.select().from(filings).where(eq(filings.personId, personId)).orderBy(asc(filings.year), asc(filings.version))
  const owed: Owed[] = []
  for (const [year, versions] of Map.groupBy(rows, r => r.year)) {
    const last = versions.at(-1)
    const balance = await balanceOf(db, personId, year, versions)
    if (!last || !balance || balance.sen === 0) continue
    const form = last.snapshot.form ?? 'BE'
    owed.push({
      year, version: last.version, sen: balance.sen, form, due: (await rulesOrRefuse(db, year)).filing[form].due,
      hasInstalments: balance.instalmentsSen > 0, missingPcb: balance.missingPcb,
    })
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
    await tx.update(filings).set({ settledSen: settled ? (await balanceOf(tx, personId, year, versions))?.sen ?? null : null })
      .where(and(eq(filings.personId, personId), eq(filings.year, year), eq(filings.version, version)))
  })
}
