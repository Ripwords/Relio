import { and, asc, eq, isNull } from 'drizzle-orm'
import type { Db } from '../../db/client'
import { incomeSources, incomeSuggestions } from '../../db/schema'
import type { IncomeChange, IncomeEntry, IncomeState, NewIncome } from '../../shared/chat'
import { realDate } from '../lib/receipt-text'
import { decryptText, encryptText } from '../utils/encryption'
import { canonical, found, refuse, yearOf, type Tx } from './common'
import { addEvent, addSource, setSourceYear, updateSource } from './income'
import { getTaxpayer } from './people'
import { checkYear } from './rules'

type Row = typeof incomeSuggestions.$inferSelect
interface Contents { change: IncomeChange, sourceName: string }

const contentsOf = (row: Row, key: string): Contents => JSON.parse(decryptText(row.content, key)) as Contents

export function checkDate(date: string): void {
  const [, year, month, day] = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date) ?? []
  if (!year || realDate(Number(year), Number(month), Number(day)) !== date) throw refuse(`"${date.slice(0, 20)}" is not a date. Write it as YYYY-MM-DD.`)
}

function checkAmounts(...amounts: (number | null)[]): void {
  if (amounts.some(a => a !== null && (!Number.isSafeInteger(a) || a < 0))) throw refuse('That is not an amount of money.')
}

function checkEntry({ date, amountSen, label }: Omit<IncomeEntry, 'kind'>): void {
  checkDate(date)
  checkAmounts(amountSen)
  if (amountSen === 0) throw refuse('Enter an amount above zero.')
  if (label !== null && label.length > 120) throw refuse('Describe each payment in up to 120 characters.')
}

function checkNew({ source, name, startDate, endDate, isRegular, pay, bonuses, entries, total }: NewIncome): void {
  if (!name.trim() || name.length > 120) throw refuse('Give the income a name of up to 120 characters.')
  checkDate(startDate)
  if (endDate !== null) {
    checkDate(endDate)
    if (endDate < startDate) throw refuse('The end date is before the start date.')
  }
  const job = source === 'job'
  if (!job && (pay.length || bonuses.length)) throw refuse('Only a job has monthly pay and bonuses. Use payments or a yearly total.')
  if (job && (entries.length || total)) throw refuse('A job has monthly pay and bonuses, not separate payments or a total.')
  if (source !== 'side' && isRegular !== null) throw refuse('Only side work is regular or one-off.')
  if (entries.length && total) throw refuse('Give either the separate payments or one total, not both.')
  for (const { from, monthlySen } of pay) checkEntry({ date: from, amountSen: monthlySen, label: null })
  for (const bonus of bonuses) checkEntry({ ...bonus, label: null })
  for (const entry of entries) {
    checkEntry(entry)
    checkYear(yearOf(entry.date))
  }
  if ([...pay.map(p => p.from), ...bonuses.map(b => b.date), ...entries.map(e => e.date)].some(date => date < startDate)) throw refuse(`A payment is dated before "${name}" started, on ${startDate}.`)
  if (endDate !== null && pay.some(p => p.from > endDate)) throw refuse(`A pay change is dated after "${name}" ended, on ${endDate}.`)
  if (new Set(pay.map(p => p.from)).size < pay.length) throw refuse('Two monthly pay amounts start on the same day.')
  if (total) {
    checkYear(total.year)
    checkAmounts(total.totalSen)
    if (yearOf(startDate) > total.year || (endDate !== null && yearOf(endDate) < total.year)) throw refuse(`"${name}" was not running in ${total.year}.`)
  }
}

/** Refuses a change that does not fit the person's income as it is now. Returns the name of the income it is about. */
async function checkChange(db: Tx, personId: string, change: IncomeChange): Promise<string> {
  if (change.kind === 'source') {
    checkNew(change)
    return change.name
  }
  const [row] = await db.select().from(incomeSources).where(and(eq(incomeSources.id, change.sourceId), eq(incomeSources.personId, personId), isNull(incomeSources.removedAt)))
  const source = found(row, 'income')
  if (change.kind === 'year') {
    const { year, totalSen, pcbSen, epfSen, socsoSen } = change
    checkYear(year)
    checkAmounts(totalSen, pcbSen, epfSen, socsoSen)
    if ([totalSen, pcbSen, epfSen, socsoSen].every(a => a === null)) throw refuse('Give at least one figure for the year.')
    if (source.kind !== 'job' && [pcbSen, epfSen, socsoSen].some(a => a !== null)) throw refuse('Only a job has tax, EPF and SOCSO taken from pay.')
    if (yearOf(source.startDate) > year || (source.endDate !== null && yearOf(source.endDate) < year)) throw refuse(`"${source.name}" was not running in ${year}.`)
    return source.name
  }
  const date = change.kind === 'entry' ? change.entry.date : change.date
  checkDate(date)
  if (change.kind !== 'entry' && date < source.startDate) throw refuse(`That date is before "${source.name}" started, on ${source.startDate}.`)
  if (change.kind === 'end') return source.name
  if (change.kind === 'entry') {
    checkEntry(change.entry)
    checkYear(yearOf(date))
    if (source.kind === 'job') throw refuse('A job has pay changes and bonuses, not separate payments and costs.')
    return source.name
  }
  checkEntry({ date, amountSen: change.amountSen, label: null })
  if (source.kind !== 'job') throw refuse('Only a job has pay changes and bonuses.')
  if (change.kind === 'rate' && source.endDate !== null && date > source.endDate) throw refuse(`That date is after "${source.name}" ended, on ${source.endDate}.`)
  return source.name
}

async function write(tx: Db, personId: string, change: IncomeChange): Promise<void> {
  switch (change.kind) {
    case 'source': {
      const { kind: _, source, ...income } = change
      await addSource(tx, { ...income, personId, kind: source })
      return
    }
    case 'entry':
      return addEvent(tx, change.sourceId, change.entry)
    case 'rate':
    case 'bonus':
      return addEvent(tx, change.sourceId, { kind: change.kind, date: change.date, amountSen: change.amountSen })
    case 'end':
      return updateSource(tx, change.sourceId, { endDate: change.date })
    case 'year': {
      const { totalSen, pcbSen, epfSen, socsoSen } = change
      // A figure the suggestion leaves out keeps whatever was entered before.
      const given = Object.fromEntries(Object.entries({ totalSen, pcbSen, epfSen, socsoSen }).filter(([, sen]) => sen !== null))
      return setSourceYear(tx, change.sourceId, change.year, given)
    }
  }
}

/** The same change still waiting in this chat is not suggested twice. */
export async function suggestIncome(db: Db, key: string, owner: { personId: string, chatId: string }, change: IncomeChange): Promise<string> {
  return db.transaction(async (tx) => {
    await getTaxpayer(tx, owner.personId)
    const contents: Contents = { change, sourceName: await checkChange(tx, owner.personId, change) }
    const open = await tx.select().from(incomeSuggestions)
      .where(and(eq(incomeSuggestions.chatId, owner.chatId), eq(incomeSuggestions.status, 'open')))
    const same = open.find(row => canonical(contentsOf(row, key).change) === canonical(change))
    if (same) return same.id
    const [row] = await tx.insert(incomeSuggestions).values({ ...owner, content: encryptText(JSON.stringify(contents), key) })
      .returning({ id: incomeSuggestions.id })
    return found(row, 'suggestion').id
  })
}

/** Pressing twice adds once: the second press waits for the first and finds it done. */
export async function addIncomeSuggestion(db: Db, key: string, id: string): Promise<void> {
  await db.transaction(async (tx) => {
    const [row] = await tx.select().from(incomeSuggestions).where(eq(incomeSuggestions.id, id)).for('update')
    const suggestion = found(row, 'suggestion')
    if (suggestion.status === 'added') return
    if (suggestion.status === 'dismissed') throw refuse('This suggestion was dismissed.', 409)
    const { change } = contentsOf(suggestion, key)
    await checkChange(tx, suggestion.personId, change)
    await write(tx, suggestion.personId, change)
    await tx.update(incomeSuggestions).set({ status: 'added' }).where(eq(incomeSuggestions.id, id))
  })
}

export async function dismissIncomeSuggestion(db: Db, id: string): Promise<void> {
  await db.transaction(async (tx) => {
    const [row] = await tx.select().from(incomeSuggestions).where(eq(incomeSuggestions.id, id)).for('update')
    if (found(row, 'suggestion').status === 'added') throw refuse('This was already added to your income.', 409)
    await tx.update(incomeSuggestions).set({ status: 'dismissed' }).where(eq(incomeSuggestions.id, id))
  })
}

/** Takes back a suggestion of this chat that nobody has answered yet. */
export async function withdrawIncome(db: Db, chatId: string, id: string): Promise<boolean> {
  const gone = await db.update(incomeSuggestions).set({ status: 'dismissed' })
    .where(and(eq(incomeSuggestions.id, id), eq(incomeSuggestions.chatId, chatId), eq(incomeSuggestions.status, 'open'))).returning({ id: incomeSuggestions.id })
  return gone.length > 0
}

export async function incomeStates(db: Db, key: string, chatId: string): Promise<IncomeState[]> {
  const rows = await db.select().from(incomeSuggestions)
    .where(eq(incomeSuggestions.chatId, chatId)).orderBy(asc(incomeSuggestions.createdAt), asc(incomeSuggestions.id))
  const names = new Map((await db.select({ id: incomeSources.id, name: incomeSources.name }).from(incomeSources)
    .innerJoin(incomeSuggestions, and(eq(incomeSuggestions.personId, incomeSources.personId), eq(incomeSuggestions.chatId, chatId)))).map(s => [s.id, s.name]))
  return rows.map((suggestion) => {
    const { change, sourceName } = contentsOf(suggestion, key)
    return { id: suggestion.id, status: suggestion.status, change, sourceName: change.kind === 'source' ? sourceName : names.get(change.sourceId) ?? sourceName }
  })
}
