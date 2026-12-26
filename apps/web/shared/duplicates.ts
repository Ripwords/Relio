import type { RecordKind } from './records'

/** What is compared to tell whether two documents are the same piece of paper. */
interface Copy {
  id: string
  kind: RecordKind | null
  documentDate: string | null
  totalSen: number | null
  issuer: { key: string } | null
  pay: { form: string, period: string | null, grossSen: number | null } | null
}

/** A bill and its photo can carry dates this far apart: the day it was issued and the day it was paid. */
const NEAR_DAYS = 3
/** Past this, two documents are two bills, whatever else matches. */
const FAR_DAYS = 7
const DAY = 86_400_000

/** Whole days between two dates. Null when either is missing. */
const daysApart = (a: string | null, b: string | null): number | null => a === null || b === null ? null : Math.abs(Date.parse(a) - Date.parse(b)) / DAY

/** Two amounts that are both known and not the same. */
const differ = (a: number | null, b: number | null): boolean => a !== null && b !== null && a !== b

/** A total of nothing says no more than a missing one. */
const totalOf = (copy: Copy): number | null => copy.totalSen || null

const samePay = (a: Copy, b: Copy): boolean => a.kind === 'income' && b.kind === 'income' && a.pay !== null && b.pay !== null
  && a.pay.form !== 'EA' && a.pay.form === b.pay.form && a.pay.period !== null && a.pay.period === b.pay.period
  && a.issuer !== null && a.issuer.key === b.issuer?.key
  // A bonus paid in the same month has a payslip of its own.
  && !differ(a.pay.grossSen, b.pay.grossSen) && !differ(totalOf(a), totalOf(b))

function alike(a: Copy, b: Copy): boolean {
  const apart = daysApart(a.documentDate, b.documentDate)
  if (apart !== null && apart > FAR_DAYS) return false
  if (samePay(a, b)) return true
  const total = totalOf(a)
  if (total === null || total !== totalOf(b) || apart === null || apart > NEAR_DAYS) return false
  return a.issuer === null || b.issuer === null || a.issuer.key === b.issuer.key
}

/** One way to write a pair, whichever document is named first. */
export const pairOf = (one: string, other: string): { a: string, b: string } => one < other ? { a: one, b: other } : { a: other, b: one }
const nameOf = (one: string, other: string): string => Object.values(pairOf(one, other)).join(' ')

/**
 * Documents that look like the same bill kept twice, such as the PDF from an email and a photo of the paper.
 * Each is listed with the others it looks like, in the order given. Pairs the person said are different are left out.
 */
export function likelyDuplicates(items: readonly Copy[], distinct: Iterable<readonly [string, string]> = []): Map<string, string[]> {
  const apart = new Set([...distinct].map(([one, other]) => nameOf(one, other)))
  const found = new Map<string, string[]>()
  for (const item of items) {
    const others = items.filter(other => other.id !== item.id && !apart.has(nameOf(item.id, other.id)) && alike(item, other)).map(other => other.id)
    if (others.length) found.set(item.id, others)
  }
  return found
}
