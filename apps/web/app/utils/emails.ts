import { day, shortDay } from './format'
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

/** The groups of each year, newest first. A year gets a heading unless everything waiting is from this year. */
export function emailYears(groups: EmailGroup[], thisYear: number): { year: number, heading: string | null, groups: EmailGroup[] }[] {
  const years = [...Map.groupBy(groups, g => g.year)]
  const plain = years.length === 1 && years[0]?.[0] === thisYear
  return years.map(([year, own]) => ({ year, heading: plain ? null : String(year), groups: own }))
}

export const senderLabel = (find: EmailItem): string => find.vendor ?? find.senderName ?? find.sender

/** Every payslip has the same sender, so what tells those apart is the date. A date from another year than this one says its year. */
export const emailLines = (find: EmailItem, thisYear = yearOf(find)): { lead: string, detail: string } => {
  const subject = find.subject || 'No subject'
  return find.what === 'pay' || find.what === 'tax'
    ? { lead: day(find.sentOn), detail: `${senderLabel(find)} · ${subject}` }
    : { lead: senderLabel(find), detail: `${yearOf(find) === thisYear ? shortDay(find.sentOn) : day(find.sentOn)} · ${subject}` }
}

export function decisionLabel(keep: number, aside: number): string {
  if (!aside) return `Keep ${keep}`
  return keep ? `Keep ${keep}, set aside ${aside}` : `Set aside ${aside}`
}
