import { day, plural, shortDay } from './format'
import type { listFinds } from '~~/server/services/mailboxes'
import type { MailWhat } from '~~/shared/mail'

export type EmailItem = Awaited<ReturnType<typeof listFinds>>['waiting'][number]
export interface EmailGroup { key: string, year: number, title: string, hint: string, finds: EmailItem[], totalSen: number | null }

const GROUPS: Record<Exclude<MailWhat, 'receipt'>, { title: string, hint: string }> = {
  pay: { title: 'Payslips', hint: 'Proof of what you earned and the tax already taken from it.' },
  tax: { title: 'Tax and contributions', hint: 'Notices and statements to check your tax return against.' },
  insurance: { title: 'Insurance', hint: 'Premiums can lower your tax.' },
  donation: { title: 'Donations', hint: 'Gifts to approved bodies can lower your tax.' },
}
const ORDER = ['pay', 'tax', 'insurance', 'donation']

const yearOf = (find: EmailItem): number => Number(find.sentOn.slice(0, 4))

/**
 * Same year and kind, or for receipts the same relief, so that one decision can cover many emails.
 * A relief is counted by the year, so emails from two years never share a group or a total.
 */
export function groupEmails(finds: EmailItem[]): EmailGroup[] {
  const groups = [...Map.groupBy(finds, f => `${yearOf(f)}:${f.what === 'receipt' ? `receipt:${f.relief ?? ''}` : f.what}`)].map(([key, own]): EmailGroup => {
    const [first] = own
    const kind = first?.what ?? 'receipt'
    const about = !first || first.what === 'receipt'
      ? { title: first?.relief ?? 'Other receipts', hint: first?.relief ? 'Receipts that may fit this relief.' : 'No matching relief was found.' }
      : GROUPS[first.what]
    const amounts = own.flatMap(f => f.totalSen === null ? [] : [f.totalSen])
    // Pay and tax notices often repeat the same money, so a sum of them would mislead.
    const adds = kind !== 'pay' && kind !== 'tax' && amounts.length > 0
    return { key, year: first ? yearOf(first) : 0, ...about, finds: own, totalSen: adds ? amounts.reduce((a, b) => a + b, 0) : null }
  })
  const place = (g: EmailGroup): number => {
    const kind = g.finds[0]?.what ?? 'receipt'
    return ORDER.includes(kind) ? ORDER.indexOf(kind) : ORDER.length
  }
  return groups.sort((a, b) => b.year - a.year || place(a) - place(b) || (b.totalSen ?? 0) - (a.totalSen ?? 0) || a.title.localeCompare(b.title))
}

export interface EmailYear { year: number, heading: string | null, groups: EmailGroup[], finds: EmailItem[], /** What its groups are and how many each holds, for a year that is folded. */ summary: string }

/** The groups of each year, newest first. A year gets a heading unless everything waiting is from this year. */
export function emailYears(groups: EmailGroup[], thisYear: number): EmailYear[] {
  const years = [...Map.groupBy(groups, g => g.year)]
  const plain = years.length === 1 && years[0]?.[0] === thisYear
  return years.map(([year, own]) => ({
    year, heading: plain ? null : String(year), groups: own, finds: own.flatMap(g => g.finds),
    summary: own.map(g => `${g.title} ${g.finds.length}`).join(', '),
  }))
}

/** The tick box of a group or a year, and how many of its emails are ticked. */
export function ticksOf(finds: EmailItem[], unticked: ReadonlySet<string>): { box: boolean | 'indeterminate', count: string } {
  const ticked = finds.filter(f => !unticked.has(f.id)).length
  if (ticked === finds.length) return { box: true, count: plural(ticked, 'email') }
  return { box: ticked ? 'indeterminate' : false, count: `${ticked} of ${finds.length} ticked` }
}

/** Ticks or unticks all of these, and leaves every other email as it was. */
export function tickAll(unticked: ReadonlySet<string>, finds: EmailItem[], on: boolean): Set<string> {
  const next = new Set(unticked)
  for (const { id } of finds) {
    if (on) next.delete(id)
    else next.add(id)
  }
  return next
}

/** With several years waiting only the newest is open, so that the page is not hundreds of rows long. What someone opened or folded stays that way. */
export const openYear = (years: EmailYear[], year: number, chosen: ReadonlyMap<number, boolean>): boolean => chosen.get(year) ?? year === years[0]?.year

/** What the one button does: which emails it keeps, which it sets aside, and how it says so. */
export function emailDecision(years: EmailYear[], unticked: ReadonlySet<string>): { keep: string[], aside: string[], label: string } {
  const ids = (finds: EmailItem[], ticked: boolean): string[] => finds.filter(f => unticked.has(f.id) !== ticked).map(f => f.id)
  const keep = years.flatMap(y => ids(y.finds, true))
  const from = years.filter(y => ids(y.finds, true).length)
  // One year waiting is already named by the page, or needs no name at all.
  const where = years.length < 2 ? '' : from.length === 1 ? ` from ${from[0]?.year}` : ` from ${from.length} years`
  const aside = years.flatMap(y => ids(y.finds, false))
  return { keep, aside, label: decisionLabel(keep.length, aside.length, where) }
}

export const senderLabel = (find: EmailItem): string => find.vendor ?? find.senderName ?? find.sender

/** Every payslip has the same sender, so what tells those apart is the date. A date from another year than this one says its year. */
export const emailLines = (find: EmailItem, thisYear = yearOf(find)): { lead: string, detail: string } => {
  const subject = find.subject || 'No subject'
  return find.what === 'pay' || find.what === 'tax'
    ? { lead: day(find.sentOn), detail: `${senderLabel(find)} · ${subject}` }
    : { lead: senderLabel(find), detail: `${yearOf(find) === thisYear ? shortDay(find.sentOn) : day(find.sentOn)} · ${subject}` }
}

export function decisionLabel(keep: number, aside: number, where = ''): string {
  if (!aside) return `Keep ${keep}${where}`
  return keep ? `Keep ${keep}${where}, set aside ${aside}` : `Set aside ${aside}`
}
