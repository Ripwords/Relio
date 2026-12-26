import type { EducationLevel, MaritalStatus } from '@relio/tax-rules'
import { emptyFacts, type Dependent, type Facts, type Property } from '@relio/tax-engine'
import { and, asc, eq, inArray, or } from 'drizzle-orm'
import type { Db } from '../../db/client'
import { childYears, claims, documents, filings, incomeSources, instalments, people, personYears, priorClaims } from '../../db/schema'
import { found, refuse, yearOf, type Tx } from './common'

type Person = typeof people.$inferSelect

export const listPeople = (db: Db): Promise<Person[]> => db.select().from(people).orderBy(asc(people.createdAt), asc(people.id))

export async function getTaxpayer(db: Tx, id: string): Promise<Person> {
  const [row] = await db.select().from(people).where(and(eq(people.id, id), eq(people.role, 'taxpayer')))
  return found(row, 'person')
}

export interface NewTaxpayer { name: string, birthDate: string | null, gender: 'female' | 'male' | null, spouseOf?: string, /** A year both were married to each other. */ marriedIn?: number }

export async function addTaxpayer(db: Db, input: NewTaxpayer): Promise<Person> {
  return db.transaction(async (tx) => {
    const { spouseOf, marriedIn, ...fields } = input
    if (spouseOf) {
      const [other] = await tx.select().from(people).where(eq(people.id, spouseOf)).for('update')
      if (found(other, 'person').spouseId) throw refuse('This person already has a spouse here.')
    }
    const [row] = await tx.insert(people).values({ ...fields, role: 'taxpayer', spouseId: spouseOf ?? null }).returning()
    const person = found(row, 'person')
    if (spouseOf) {
      await tx.update(people).set({ spouseId: person.id }).where(eq(people.id, spouseOf))
      if (marriedIn) for (const id of [spouseOf, person.id]) await savePersonYear(tx, id, marriedIn, { maritalStatus: 'married' })
    }
    return person
  })
}

export async function updatePerson(db: Db, id: string, patch: Partial<Pick<Person, 'name' | 'birthDate' | 'gender'>>): Promise<void> {
  const rows = await db.update(people).set(patch).where(eq(people.id, id)).returning({ id: people.id })
  found(rows[0], 'person')
}

/** Only for someone added by mistake. Anyone with records stays, because the records need an owner. */
export async function removePerson(db: Db, id: string): Promise<void> {
  await db.transaction(async (tx) => {
    // The lock stops a record being added for them between the checks and the removal.
    const [person] = await tx.select({ id: people.id }).from(people).where(eq(people.id, id)).for('update')
    found(person, 'person')
    // The first person added is the one using the app, as Settings shows it.
    const [you] = await tx.select({ id: people.id }).from(people).orderBy(asc(people.createdAt), asc(people.id)).limit(1)
    if (you?.id === id) throw refuse('You cannot remove yourself.')
    const [source] = await tx.select({ id: incomeSources.id }).from(incomeSources).where(eq(incomeSources.personId, id)).limit(1)
    const [claim] = await tx.select({ id: claims.id }).from(claims).where(or(eq(claims.personId, id), eq(claims.childId, id))).limit(1)
    const [document] = await tx.select({ id: documents.id }).from(documents).where(eq(documents.personId, id)).limit(1)
    const [filing] = await tx.select({ year: filings.year }).from(filings).where(eq(filings.personId, id)).limit(1)
    if (source || claim || document || filing) throw refuse('This person has records. Remove those first.')
    await tx.delete(people).where(eq(people.id, id))
  })
}

export interface NewChild { name: string, birthDate: string, claimedBy: string }

export async function addChild(db: Db, input: NewChild): Promise<Person> {
  return db.transaction(async (tx) => {
    const [row] = await tx.insert(people).values({ name: input.name, birthDate: input.birthDate, role: 'child' }).returning()
    const child = found(row, 'child')
    await tx.insert(childYears).values({ childId: child.id, year: yearOf(input.birthDate), shares: { [input.claimedBy]: 100 } })
    return child
  })
}

export interface ChildYearInput {
  education?: EducationLevel | null
  isDisabled?: boolean | null
  isMarried?: boolean | null
  incomeExceedsRelief?: boolean | null
  shares?: Record<string, number>
}

export async function saveChildYear(db: Tx, childId: string, year: number, patch: ChildYearInput): Promise<void> {
  const [kid] = await db.select().from(people).where(and(eq(people.id, childId), eq(people.role, 'child')))
  const rows = await db.select().from(childYears).where(eq(childYears.childId, childId))
  const now = childAnswers(found(kid, 'child'), rows, year)
  const shares = patch.shares ?? now.shares
  if (Object.values(shares).reduce((a, b) => a + b, 0) > 100) throw refuse('The shares for one child cannot add up to more than 100%.')
  const values = { ...now, ...patch, shares }
  await db.insert(childYears).values({ childId, year, ...values })
    .onConflictDoUpdate({ target: [childYears.childId, childYears.year], set: values })
}

/** The answers in force for a year: its own, else the nearest earlier ones, else the nearest later ones. */
function nearest<T extends { year: number }>(rows: T[], year: number): T | undefined {
  const sorted = [...rows].sort((a, b) => b.year - a.year)
  return sorted.find(r => r.year <= year) ?? sorted.at(-1)
}

type ChildAnswers = Pick<typeof childYears.$inferSelect, 'education' | 'isDisabled' | 'isMarried' | 'incomeExceedsRelief' | 'shares'>

/** Only what someone answered, for this year or carried into it. Null where nobody has. */
function childAnswers(kid: Person, rows: (typeof childYears.$inferSelect)[], year: number): ChildAnswers {
  const saved = nearest(rows.filter(r => r.childId === kid.id), year)
  // Study, marriage and income change quickly from 18, so those answers are not carried into another year.
  const current = ageIn(kid, year) >= 18 && saved?.year !== year ? undefined : saved
  return {
    education: current?.education ?? null,
    isDisabled: saved?.isDisabled ?? null,
    isMarried: current?.isMarried ?? null,
    incomeExceedsRelief: current?.incomeExceedsRelief ?? null,
    shares: saved?.shares ?? {},
  }
}

const ageIn = (kid: Person, year: number): number => (kid.birthDate === null ? 0 : year - yearOf(kid.birthDate))

export interface ChildInYear extends Omit<Dependent, 'sharePercent'> { name: string, shares: Record<string, number> }

export async function childrenIn(db: Tx, year: number): Promise<ChildInYear[]> {
  const kids = await db.select().from(people).where(eq(people.role, 'child')).orderBy(asc(people.birthDate), asc(people.id))
  if (!kids.length) return []
  const rows = await db.select().from(childYears).where(inArray(childYears.childId, kids.map(k => k.id)))
  return kids.filter(k => k.birthDate === null || yearOf(k.birthDate) <= year).map((kid) => {
    const answers = childAnswers(kid, rows, year)
    const age = ageIn(kid, year)
    const assumed = age > 18 ? null : false
    return {
      id: kid.id, name: kid.name, birthDate: kid.birthDate,
      education: answers.education ?? (age >= 18 ? null : 'none'),
      isDisabled: answers.isDisabled ?? assumed,
      isMarried: answers.isMarried ?? assumed,
      incomeExceedsRelief: answers.incomeExceedsRelief ?? assumed,
      shares: answers.shares,
    }
  })
}

export interface PersonYear {
  maritalStatus: MaritalStatus | null
  facts: Facts
  property: Property
  /** The year these answers were given for, when it is another year. */
  carriedFrom: number | null
}

export async function personYear(db: Tx, personId: string, year: number): Promise<PersonYear> {
  const rows = await db.select().from(personYears).where(eq(personYears.personId, personId))
  const row = nearest(rows, year)
  return {
    maritalStatus: row?.maritalStatus ?? null,
    facts: { ...emptyFacts(), ...row?.facts },
    property: { priceSen: null, agreementDate: null, firstInterestYear: null, sharePercent: 100, ...row?.property },
    carriedFrom: row && row.year !== year ? row.year : null,
  }
}

export interface PersonYearInput { maritalStatus?: MaritalStatus | null, facts?: Partial<Facts>, property?: Partial<Property> }

/** Saving anything, even nothing, confirms the carried answers for this year. */
export async function savePersonYear(db: Tx, personId: string, year: number, patch: PersonYearInput): Promise<void> {
  await getTaxpayer(db, personId)
  const now = await personYear(db, personId, year)
  const values = {
    maritalStatus: patch.maritalStatus === undefined ? now.maritalStatus : patch.maritalStatus,
    facts: { ...now.facts, ...patch.facts },
    property: { ...now.property, ...patch.property },
  }
  await db.insert(personYears).values({ personId, year, ...values })
    .onConflictDoUpdate({ target: [personYears.personId, personYears.year], set: values })
}

/** Kept apart from the year's answers, because saving those confirms the ones carried from another year. */
export async function saveInstalments(db: Db, personId: string, year: number, sen: number | null): Promise<void> {
  await getTaxpayer(db, personId)
  if (!sen) await db.delete(instalments).where(and(eq(instalments.personId, personId), eq(instalments.year, year)))
  else await db.insert(instalments).values({ personId, year, paidSen: sen })
    .onConflictDoUpdate({ target: [instalments.personId, instalments.year], set: { paidSen: sen } })
}

/** `years` lists earlier claims made before this app was used. An empty list means there were none. */
export async function savePriorClaims(db: Db, personId: string, code: string, years: number[]): Promise<void> {
  await db.insert(priorClaims).values({ personId, code, years })
    .onConflictDoUpdate({ target: [priorClaims.personId, priorClaims.code], set: { years } })
}
