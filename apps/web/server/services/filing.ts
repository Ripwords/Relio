import { ENGINE_VERSION, assess, compareHousehold, type Assessment, type YearInput } from '@relio/tax-engine'
import { and, eq, max } from 'drizzle-orm'
import type { Db } from '../../db/client'
import { filings } from '../../db/schema'
import { refuse, type Tx } from './common'
import { deductedFrom } from './income'
import { getTaxpayer, saveChildYear, savePersonYear } from './people'
import { changedRuleNames, rulesOrRefuse } from './rules'
import { formFor, formWhy, prepare, type Prepared } from './year'

/** `jointWithSpouse`: this person's income is on their spouse's return. */
export type FilingType = 'separate' | 'joint' | 'jointWithSpouse'

export interface FiledSnapshot {
  type: FilingType
  ruleRevision: number
  engineVersion: number
  input: YearInput
  sources: { name: string, kind: string, sen: number, basis: string }[]
  /** Null when the figures are on the spouse's return. */
  assessment: Assessment | null
  /** Names of the rules the owner had changed. */
  changedRules?: string[]
  /** Absent in years filed before Relio kept them. */
  form?: 'B' | 'BE'
  /** Tax already taken from pay by everyone on this return. Null when a job's figure was missing. */
  deductedSen?: number | null
}

export interface FileInput {
  personId: string
  year: number
  filedOn: string
  type: FilingType
  /** The person said the details carried into this year from an earlier one are still right. It speaks for them only, not for their spouse. */
  detailsSame?: boolean
}

export async function fileYear(db: Db, { personId, year, filedOn, type, detailsSame = false }: FileInput, today: string, askedId = personId): Promise<void> {
  const rules = await rulesOrRefuse(db, year)
  if (rules.status !== 'law') throw refuse(`The rules for ${year} are not law yet, so it cannot be marked as filed.`)
  if (filedOn <= `${year}-12-31`) throw refuse(`${year} had not ended on that date.`)
  if (filedOn > today) throw refuse('The filing date is in the future.')

  const person = await getTaxpayer(db, personId)
  if (type === 'jointWithSpouse') {
    if (!person.spouseId) throw refuse('Add your spouse before filing together.')
    return fileYear(db, { personId: person.spouseId, year, filedOn, type: 'joint', detailsSame }, today, askedId)
  }
  const own = await prepare(db, personId, year)
  // The return is on Form BE or Form B, and only the person can say which.
  const open = formWhy(own.sources).formOpen
  if (open) throw refuse(`Say first how you are paid for ${open.name}, on the Income page. It decides whether this is Form BE or Form B.`)
  /** Filing freezes the year's details. Ones carried from an earlier year and never checked are not frozen without being asked about. */
  const checked = async (id: string, name: string, from: number | null): Promise<void> => {
    if (from === null || (id === askedId && detailsSame)) return
    if (id === askedId) throw refuse(`Your details for ${year} were carried from ${from}. Check them first.`)
    throw refuse(`${name}’s details for ${year} were carried from ${from}. Choose their name and check them first.`)
  }
  await checked(personId, person.name, own.answers.carriedFrom)
  const changedRules = await changedRuleNames(db, year)
  const snapshot = (from: Prepared, kind: FilingType, assessment: Assessment | null, onReturn = from.sources): FiledSnapshot => ({
    type: kind, ruleRevision: rules.revision, engineVersion: ENGINE_VERSION, input: from.input, assessment,
    form: formFor(from.sources), deductedSen: assessment && deductedFrom(onReturn),
    ...(changedRules.length && { changedRules }),
    sources: from.sources.map(({ name, kind: k, sen, basis }) => ({ name, kind: k, sen, basis })),
  })
  const add = async (tx: Tx, id: string, from: Prepared, value: FiledSnapshot): Promise<void> => {
    // Answers carried from another year, or following from the year of the marriage, become this year's own, so nothing changed later can change a filed one.
    await savePersonYear(tx, id, year, {}, true)
    for (const child of from.children) await saveChildYear(tx, child.id, year, {})
    const [row] = await tx.select({ version: max(filings.version) }).from(filings).where(and(eq(filings.personId, id), eq(filings.year, year)))
    await tx.insert(filings).values({ personId: id, year, version: (row?.version ?? 0) + 1, filedOn, snapshot: value })
  }

  if (type === 'separate') {
    await db.transaction(tx => add(tx, personId, own, snapshot(own, 'separate', assess(rules, own.input))))
    return
  }
  const { spouseId } = person
  if (!spouseId) throw refuse('Add your spouse before filing together.')
  const other = await prepare(db, spouseId, year)
  await checked(spouseId, (await getTaxpayer(db, spouseId)).name, other.answers.carriedFrom)
  const { joint } = compareHousehold(rules, own.input, other.input)
  if (joint.available !== true) throw refuse('Filing together needs both of you to have income and to have lived together all year.')
  await db.transaction(async (tx) => {
    await add(tx, personId, own, snapshot(own, 'joint', joint.underA, [...own.sources, ...other.sources]))
    await add(tx, spouseId, other, snapshot(other, 'jointWithSpouse', null))
  })
}
