import type { RecordKind } from './records'

/** What is compared to tell whether two documents are the same piece of paper. */
interface Copy {
  id: string
  kind: RecordKind | null
  documentDate: string | null
  totalSen: number | null
  issuer: { key: string } | null
  pay: { form: string, period: string | null } & Record<PaidFigure, number | null> | null
}

/** A bill and its photo can carry dates this far apart: the day it was issued and the day it was paid. */
const NEAR_DAYS = 3
/** Past this, two documents are two bills, whatever else matches. */
const FAR_DAYS = 7
const DAY = 86_400_000
/** The most copies one press moves to the bin. The notice lets no more be ticked, and the server takes no more. */
export const BIN_AT_ONCE = 20

/** Two amounts that are both known and not the same. */
const differ = (a: number | null, b: number | null): boolean => a !== null && b !== null && a !== b

/** The amounts printed on a payslip that a reading keeps: the pay, and what was taken from it. */
const PAID_FIGURES = ['grossSen', 'pcbSen', 'epfSen', 'socsoSen'] as const
type PaidFigure = typeof PAID_FIGURES[number]
/** The amounts of one pay document: its pay figures, and what was paid out, which is the document's total. */
export type Paid = Record<PaidFigure, number | null> & { totalSen: number | null }

/** Whether two pay documents show different amounts paid out. A total of nothing says no more than a missing one. */
export const paidOutDiffers = (a: Pick<Paid, 'totalSen'>, b: Pick<Paid, 'totalSen'>): boolean => differ(a.totalSen || null, b.totalSen || null)

/** The pay, tax, EPF and SOCSO are the same on both, each one read alike or missing on both, and at least one was read. */
const samePay = (a: Paid, b: Paid): boolean => PAID_FIGURES.every(key => a[key] === b[key]) && PAID_FIGURES.some(key => a[key] !== null)

/**
 * Whether two pay documents for one month are two payslips, such as pay and a bonus paid apart, and never two copies of one:
 * their pay differs, or what was paid out differs along with something else on them. A different amount paid out under the same
 * pay, tax, EPF and SOCSO is more likely one payslip read twice, so that is left for the person to say.
 * Adding up a job's payslips goes by this too, so the two never disagree.
 */
export const paidApart = (a: Paid, b: Paid): boolean => differ(a.grossSen, b.grossSen) || (paidOutDiffers(a, b) && !samePay(a, b))

/** What is compared of one document, worked out once however many others it is held against. */
interface Keyed {
  copy: Copy
  /** Its date, counted in days. Null when it has none. */
  day: number | null
  /** A total of nothing says no more than a missing one. */
  total: number | null
  /** The month, kind of statement and employer of a pay document, as one text. Null for anything else, an EA form included. */
  pay: string | null
}

function keyed(copy: Copy): Keyed {
  const { kind, pay, issuer } = copy
  return {
    copy,
    day: copy.documentDate === null ? null : Date.parse(copy.documentDate) / DAY,
    total: copy.totalSen || null,
    pay: kind === 'income' && pay !== null && pay.form !== 'EA' && pay.period !== null && issuer !== null ? JSON.stringify([pay.form, pay.period, issuer.key]) : null,
  }
}

/** How many days lie between the dates of two documents. Null when either has none. */
const daysApart = (a: Keyed, b: Keyed): number | null => a.day === null || b.day === null ? null : Math.abs(a.day - b.day)

/**
 * Whether two documents tied only through other copies can still be one bill: their own dates are not too far apart,
 * and they do not name two different issuers. Two that look alike themselves always can.
 */
function canBeOne(a: Keyed, b: Keyed): boolean {
  const apart = daysApart(a, b)
  if (apart !== null && apart > FAR_DAYS) return false
  return a.copy.issuer === null || b.copy.issuer === null || a.copy.issuer.key === b.copy.issuer.key
}

function alike(a: Keyed, b: Keyed): boolean {
  const apart = daysApart(a, b)
  if (apart !== null && apart > FAR_DAYS) return false
  // A bonus paid in the same month has a payslip of its own.
  if (a.pay !== null && a.pay === b.pay && a.copy.pay && b.copy.pay && !paidApart({ ...a.copy.pay, totalSen: a.total }, { ...b.copy.pay, totalSen: b.total })) return true
  if (a.total === null || a.total !== b.total || apart === null || apart > NEAR_DAYS) return false
  return a.copy.issuer === null || b.copy.issuer === null || a.copy.issuer.key === b.copy.issuer.key
}

/** Where each value of a key is found in the list, leaving out the values only one document has. */
function shared<K>(all: readonly Keyed[], key: (item: Keyed) => K | null): number[][] {
  const groups = new Map<K, number[]>()
  all.forEach((item, at) => {
    const value = key(item)
    if (value === null) return
    const group = groups.get(value)
    if (group) group.push(at)
    else groups.set(value, [at])
  })
  return [...groups.values()].filter(group => group.length > 1)
}

/**
 * The only pairs that can be the same paper, by where each is in the list: two pay documents for one month from one employer,
 * and two documents with the same total. Each pair comes once, so a year of bills with different totals costs nothing to compare.
 */
function* pairsOf(all: readonly Keyed[]): Generator<[number, number]> {
  for (const group of shared(all, item => item.pay)) {
    for (const [n, a] of group.entries()) for (const b of group.slice(n + 1)) yield [a, b]
  }
  for (const group of shared(all, item => item.total)) {
    for (const [n, a] of group.entries()) {
      for (const b of group.slice(n + 1)) {
        // Already given above.
        if (all[a]?.pay === null || all[a]?.pay !== all[b]?.pay) yield [a, b]
      }
    }
  }
}

/** The pairs of documents that are compared at all, by where each is in the list. */
export const candidatePairs = (items: readonly Copy[]): Generator<[number, number]> => pairsOf(items.map(keyed))

/** One way to write a pair, whichever document is named first. */
export const pairOf = (one: string, other: string): { a: string, b: string } => one < other ? { a: one, b: other } : { a: other, b: one }
const nameOf = (one: string, other: string): string => Object.values(pairOf(one, other)).join(' ')

/**
 * Documents that look like the same bill kept twice, such as the PDF from an email and a photo of the paper.
 * Each is listed with the others it looks like itself, in the order given. Pairs the person said are different are left out.
 * This is the pairs only. What is shown and settled as one bill is `copiesOf`.
 */
export function likelyDuplicates(items: readonly Copy[], distinct: Iterable<readonly [string, string]> = []): Map<string, string[]> {
  const apart = new Set([...distinct].map(([one, other]) => nameOf(one, other)))
  const all = items.map(keyed)
  const like = new Map<number, number[]>()
  const note = (at: number, other: number): void => {
    const others = like.get(at)
    if (others) others.push(other)
    else like.set(at, [other])
  }
  for (const [a, b] of pairsOf(all)) {
    const [one, other] = [all[a], all[b]]
    if (!one || !other || one.copy.id === other.copy.id || !alike(one, other) || apart.has(nameOf(one.copy.id, other.copy.id))) continue
    note(a, b)
    note(b, a)
  }
  const found = new Map<string, string[]>()
  for (const at of [...like.keys()].sort((a, b) => a - b)) {
    const item = items[at]
    if (item) found.set(item.id, [...(like.get(at) ?? [])].sort((a, b) => a - b).flatMap(other => items[other]?.id ?? []))
  }
  return found
}

/**
 * Documents tied to each other, directly or through a copy between them. Every document of a group is given the same list, by its id.
 * This is only how far looking alike reaches. What is shown and settled for one document is its own list, from `copiesOf`.
 */
export function copyGroups(items: readonly { id: string, duplicateOf: readonly string[] }[]): Map<string, string[]> {
  const groups = new Map<string, string[]>()
  for (const { id, duplicateOf } of items) {
    if (!duplicateOf.length) continue
    let group = groups.get(id)
    if (!group) groups.set(id, group = [id])
    for (const other of duplicateOf) {
      const theirs = groups.get(other)
      if (theirs === group) continue
      // Two groups that turn out to be tied become one.
      for (const member of theirs ?? [other]) {
        group.push(member)
        groups.set(member, group)
      }
    }
  }
  return groups
}

/**
 * The copies of each document's bill, in the order given: the others it looks like, and the ones tied to it through those, as long as
 * the document itself can be the same bill as each. Three copies dated the 1st, the 4th and the 7th name each other, though the first
 * and the last were never matched. A document is never named when the person said the two are different, when its date is more than
 * seven days from this one's, or when the two name different issuers, however many copies lie between them: a bill paid every day is
 * not one bill, and a photo that names nobody does not make one bill of two issuers'.
 * So each document has a list of its own, and two lists can overlap without being the same. A names B exactly when B names A.
 * The badge, the notice, what a press may settle and what holds a claim back all go by this one list. A document that is nobody's copy is left out.
 */
export function copiesOf(items: readonly Copy[], distinct: Iterable<readonly [string, string]> = []): Map<string, string[]> {
  const said = [...distinct]
  const apart = new Set(said.map(([one, other]) => nameOf(one, other)))
  const tied = likelyDuplicates(items, said)
  const groups = copyGroups([...tied].map(([id, duplicateOf]) => ({ id, duplicateOf })))
  const facts = new Map(items.map(item => [item.id, keyed(item)]))
  const found = new Map<string, string[]>()
  const members = new Map<string[], string[]>()
  for (const { id } of items) {
    const [group, mine] = [groups.get(id), facts.get(id)]
    if (!group || !mine || found.has(id)) continue
    let inOrder = members.get(group)
    if (!inOrder) {
      const within = new Set(group)
      members.set(group, inOrder = [...new Set(items.flatMap(item => within.has(item.id) ? [item.id] : []))])
    }
    found.set(id, inOrder.filter((other) => {
      const theirs = facts.get(other)
      return other !== id && theirs !== undefined && !apart.has(nameOf(id, other)) && canBeOne(mine, theirs)
    }))
  }
  return found
}
