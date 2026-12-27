import type { EducationLevel, MaritalStatus } from '@relio/tax-rules'
import { emptyFacts, type Dependent, type Facts, type Property } from '@relio/tax-engine'
import { and, asc, eq, inArray, isNull, or } from 'drizzle-orm'
import type { Db } from '../../db/client'
import { childYears, claims, documents, filings, incomeSources, instalments, people, personYears, priorClaims } from '../../db/schema'
import { marriedSinceProblem, singleSinceMarriage } from '../../shared/married-since'
import { found, refuse, todayInMalaysia, yearOf, type Tx } from './common'

type Person = typeof people.$inferSelect

export const listPeople = (db: Db): Promise<Person[]> => db.select().from(people).orderBy(asc(people.createdAt), asc(people.id))

export async function getTaxpayer(db: Tx, id: string): Promise<Person> {
  const [row] = await db.select().from(people).where(and(eq(people.id, id), eq(people.role, 'taxpayer')))
  return found(row, 'person')
}

function notAhead(marriedSince: number | null): void {
  const problem = marriedSince === null ? null : marriedSinceProblem(String(marriedSince), yearOf(todayInMalaysia()))
  if (problem) throw refuse(problem)
}

export interface NewTaxpayer { name: string, birthDate: string | null, gender: 'female' | 'male' | null, spouseOf?: string, /** The year the two married. */ marriedSince?: number }

export async function addTaxpayer(db: Db, input: NewTaxpayer): Promise<Person> {
  return db.transaction(async (tx) => {
    const { spouseOf, marriedSince = null, ...fields } = input
    if (spouseOf) notAhead(marriedSince)
    if (spouseOf) {
      const [other] = await tx.select().from(people).where(eq(people.id, spouseOf)).for('update')
      if (found(other, 'person').spouseId) throw refuse('This person already has a spouse here.')
    }
    const [row] = await tx.insert(people).values({ ...fields, role: 'taxpayer', spouseId: spouseOf ?? null, marriedSince: spouseOf ? marriedSince : null }).returning()
    const person = found(row, 'person')
    // No year's own answers are written: each year works its status out from the year of the marriage.
    if (spouseOf) await tx.update(people).set({ spouseId: person.id, marriedSince }).where(eq(people.id, spouseOf))
    return person
  })
}

/** `marriedSince` is one fact about two people, so it is saved on both. */
export async function updatePerson(db: Db, id: string, { marriedSince, ...patch }: Partial<Pick<Person, 'name' | 'birthDate' | 'gender' | 'marriedSince'>>): Promise<void> {
  await db.transaction(async (tx) => {
    const [person] = await tx.select().from(people).where(eq(people.id, id)).for('update')
    const { spouseId } = found(person, 'person')
    if (Object.keys(patch).length) await tx.update(people).set(patch).where(eq(people.id, id))
    if (marriedSince === undefined) return
    if (!spouseId) throw refuse('Add your spouse first.')
    notAhead(marriedSince)
    await tx.update(people).set({ marriedSince }).where(inArray(people.id, [id, spouseId]))
  })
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
    const [source] = await tx.select({ id: incomeSources.id }).from(incomeSources).where(and(eq(incomeSources.personId, id), isNull(incomeSources.removedAt))).limit(1)
    const [claim] = await tx.select({ id: claims.id }).from(claims).where(or(eq(claims.personId, id), eq(claims.childId, id))).limit(1)
    const [document] = await tx.select({ id: documents.id }).from(documents).where(eq(documents.personId, id)).limit(1)
    const [filing] = await tx.select({ year: filings.year }).from(filings).where(eq(filings.personId, id)).limit(1)
    if (source || claim || document || filing) throw refuse('This person has records. Remove those first.')
    // The year of a marriage goes with the spouse it was to.
    await tx.update(people).set({ marriedSince: null }).where(eq(people.spouseId, id))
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

/**
 * The answers in force for a year: its own, else the nearest earlier ones. Never a later year's: what happened later
 * (a marriage, a child, a disability, a home) says nothing about the years before it.
 */
function nearest<T extends { year: number }>(rows: T[], year: number): T | undefined {
  return [...rows].sort((a, b) => b.year - a.year).find(r => r.year <= year)
}

type ChildAnswers = Pick<typeof childYears.$inferSelect, 'education' | 'isDisabled' | 'isMarried' | 'incomeExceedsRelief' | 'shares'>

/** Only what someone answered, for this year or carried into it. Null where nobody has. */
function childAnswers(kid: Person, rows: (typeof childYears.$inferSelect)[], year: number): ChildAnswers {
  const own = rows.filter(r => r.childId === kid.id)
  const saved = nearest(own, year)
  // Study, marriage and income change quickly from 18, so those answers are not carried into another year.
  const current = ageIn(kid, year) >= 18 && saved?.year !== year ? undefined : saved
  return {
    education: current?.education ?? null,
    isDisabled: saved?.isDisabled ?? null,
    isMarried: current?.isMarried ?? null,
    incomeExceedsRelief: current?.incomeExceedsRelief ?? null,
    // Who claims the child was said when the child was added, for the year of birth. A year before that row exists only after
    // the date of birth was corrected, and the same answer is meant.
    shares: (saved ?? [...own].sort((a, b) => a.year - b.year)[0])?.shares ?? {},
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
  /**
   * Nobody answered this for the year. `marriage`: it follows from the year the person married.
   * `later`: it follows from a later year in which the person was still single.
   */
  maritalFrom: 'marriage' | 'later' | null
  /** The year `maritalFrom` goes by: the year of the marriage, or the later year that says single. */
  maritalFromYear: number | null
  /** The status disagrees with the year of the marriage, and is left as it is: a year’s own “married” before it, or a filed year. */
  checkMarriage: boolean
  facts: Facts
  property: Property
  /** The earlier year these answers were given for, when this year has none of its own. */
  carriedFrom: number | null
}

interface StatusIn { status: MaritalStatus | null, from: PersonYear['maritalFrom'], fromYear: number | null, check: boolean }

/**
 * A year’s marital status. `answered` is what the year says itself or carries from the latest earlier year, given in `answeredFor`.
 * With a year of marriage: married from then on, unless a divorce or a death was recorded since, and single before it unless a year says otherwise.
 * “Single” means never married, so it cannot stand in a year since the marriage, and someone single in a later year was single in
 * every year before it: `singleIn` is the nearest later year with a status of its own, when that status is single.
 * Married, divorced or widowed later says nothing about earlier. A filed year is never worked out again.
 */
export function statusIn(year: number, answered: MaritalStatus | null, answeredFor: number | null, marriedSince: number | null, filed: boolean, singleIn: number | null = null): StatusIn {
  const settled = (status: MaritalStatus | null): StatusIn => ({
    status, from: null, fromYear: null,
    check: marriedSince !== null && (year < marriedSince ? status === 'married' : status === null || status === 'single'),
  })
  if (filed) return settled(answered)
  if (marriedSince === null || year < marriedSince) {
    if (answered !== null) return settled(answered)
    if (marriedSince !== null) return { status: 'single', from: 'marriage', fromYear: marriedSince, check: false }
    return singleIn === null ? settled(null) : { status: 'single', from: 'later', fromYear: singleIn, check: false }
  }
  const ended = (answered === 'divorced' || answered === 'widowed') && answeredFor !== null && answeredFor >= marriedSince
  return ended || answered === 'married' ? settled(answered) : { status: 'married', from: 'marriage', fromYear: marriedSince, check: false }
}

/** What a year says itself or carries, before the year of the marriage and the later years are taken into account. */
async function answersIn(db: Tx, personId: string, year: number) {
  const person = await getTaxpayer(db, personId)
  const rows = await db.select().from(personYears).where(eq(personYears.personId, personId))
  const row = nearest(rows, year)
  const [filed] = await db.select({ year: filings.year }).from(filings).where(and(eq(filings.personId, personId), eq(filings.year, year))).limit(1)
  const later = rows.filter(r => r.year > year && r.maritalStatus !== null).sort((a, b) => a.year - b.year)[0]
  return { person, row, filed: !!filed && row?.year === year, singleIn: later?.maritalStatus === 'single' ? later.year : null }
}

export async function personYear(db: Tx, personId: string, year: number): Promise<PersonYear> {
  const { person, row, filed, singleIn } = await answersIn(db, personId, year)
  const { status, from, fromYear, check } = statusIn(year, row?.maritalStatus ?? null, row?.year ?? null, person.marriedSince, filed, singleIn)
  return {
    maritalStatus: status, maritalFrom: from, maritalFromYear: fromYear, checkMarriage: check,
    facts: { ...emptyFacts(), ...row?.facts },
    property: { priceSen: null, agreementDate: null, firstInterestYear: null, sharePercent: 100, ...row?.property },
    carriedFrom: row && row.year !== year ? row.year : null,
  }
}

export interface PersonYearInput { maritalStatus?: MaritalStatus | null, facts?: Partial<Facts>, property?: Partial<Property> }

/**
 * Saving anything, even nothing, confirms the carried answers for this year.
 * A status that only follows from the year of the marriage, or from a later year, is not written down, so correcting that year corrects this one too.
 * `freeze` writes it down: a filed year keeps what it was filed with.
 */
export async function savePersonYear(db: Tx, personId: string, year: number, patch: PersonYearInput, freeze = false): Promise<void> {
  const { person: { marriedSince }, row } = await answersIn(db, personId, year)
  if (singleSinceMarriage(patch.maritalStatus, year, marriedSince)) {
    throw refuse(`You married in ${marriedSince}. Choose Divorced or Widowed, or change the year in Settings.`)
  }
  const now = await personYear(db, personId, year)
  const values = {
    maritalStatus: patch.maritalStatus !== undefined ? patch.maritalStatus : freeze ? now.maritalStatus : row?.maritalStatus ?? null,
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
