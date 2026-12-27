import type { MailHeader } from './mail-rules'

/** What a mail server is asked for. Every part given must hold, and `any` holds when one of its parts does. */
export interface MailQuery {
  from?: string
  subject?: string
  text?: string
  /** Days as YYYY-MM-DD: from this day up to, but not on, the other. */
  since?: string
  before?: string
  messageId?: string
  uid?: number
  /** Gmail's own search words. Only asked of a server that says it understands them. */
  raw?: string
  /** Gmail's number for a conversation or for one email, in decimal. Only asked of such a server too. */
  gmailThread?: string
  gmailMessage?: string
  any?: MailQuery[]
}

/** An email kept before as a payslip of the job: who sent it, under what subject, with which files. */
export interface KnownMail { from: string, subject: string, files: string[] }
export interface Hunt { period: string, known: KnownMail[] }

const MONTHS: [string, string, string][] = [
  ['january', 'januari', 'jan'], ['february', 'februari', 'feb'], ['march', 'mac', 'mar'], ['april', 'april', 'apr'], ['may', 'mei', 'may'], ['june', 'jun', 'jun'],
  ['july', 'julai', 'jul'], ['august', 'ogos', 'aug'], ['september', 'september', 'sep'], ['october', 'oktober', 'oct'], ['november', 'november', 'nov'], ['december', 'disember', 'dec'],
]
const MONTH_WORDS = [...new Set(MONTHS.flat().concat('sept', 'okt', 'dis', 'ogo'))].sort((a, b) => b.length - a.length)
const MONTH_WORD = new RegExp(`(?<![a-z])(?:${MONTH_WORDS.join('|')})(?![a-z])`, 'g')
const PAY_WORDS = ['payslip', 'pay slip', 'salary', 'payroll', 'gaji']
/** Mail from these is from a person, so the part after the @ says nothing about who else sends from it. */
const SHARED_DOMAINS = new Set(['gmail.com', 'googlemail.com', 'yahoo.com', 'yahoo.com.my', 'hotmail.com', 'outlook.com', 'live.com', 'icloud.com', 'me.com', 'proton.me', 'protonmail.com'])
/** A payslip email comes at the end of its month or early in the next. A late one still falls inside this. */
const WINDOW_DAYS = 75
const MOST_SENDERS = 3

const cap = (word: string): string => word.charAt(0).toUpperCase() + word.slice(1)
const added = (date: string, days: number): string => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)
export const senderOf = (from: string): string => (/<([^<>]+)>\s*$/.exec(from)?.[1] ?? from).trim().toLowerCase()
const domainOf = (address: string): string => address.split('@')[1] ?? ''

/** One month the ways a payroll system writes it, such as Oct 2026, Oktober 2026, 10/2026 and 2026-10. */
export function monthSpellings(period: string): string[] {
  const [year = '', month = ''] = period.split('-')
  const names = MONTHS[Number(month) - 1] ?? []
  return [...new Set([...names.map(n => `${cap(n)} ${year}`), `${month}/${year}`, `${month}-${year}`, `${year}-${month}`, `${year}${month}`])]
}

/** The month a subject or file name is for, as YYYY-MM, when it names one with its year. */
export function monthNamed(text: string): string | null {
  const low = text.toLowerCase().replace(/[_.]+/g, ' ')
  const word = new RegExp(`\\b(${MONTH_WORDS.join('|')})[\\s,'-]*((?:19|20)\\d\\d)\\b`).exec(low)
  if (word) {
    const at = MONTHS.findIndex(names => names.includes(word[1]!) || names.some(n => n.slice(0, 3) === word[1]!.slice(0, 3)))
    if (at >= 0) return `${word[2]}-${String(at + 1).padStart(2, '0')}`
  }
  const yearFirst = /\b((?:19|20)\d\d)[-/ ]?(0[1-9]|1[0-2])\b(?![-/]\d)/.exec(low)
  if (yearFirst) return `${yearFirst[1]}-${yearFirst[2]}`
  const monthFirst = /(?<![-/\d])\b(0?[1-9]|1[0-2])[-/]((?:19|20)\d\d)\b/.exec(low)
  return monthFirst ? `${monthFirst[2]}-${monthFirst[1]!.padStart(2, '0')}` : null
}

/** A subject or file name without what changes from month to month, so two months of one payroll run look alike. */
export const shapeOf = (text: string): string => text.toLowerCase().replace(/\d+/g, '#').replace(/[\s_]+/g, ' ').replace(MONTH_WORD, 'm').trim()

/** The words every one of these subjects has, in the order of the first, without months and numbers. */
export function stableWords(subjects: string[]): string[] {
  const words = (subject: string): string[] => shapeOf(subject).split(/[^\p{L}]+/u).filter(w => w.length >= 3)
  const [first, ...rest] = subjects.filter(Boolean).map(words)
  return [...new Set(first ?? [])].filter(w => rest.every(other => other.includes(w)))
}

/**
 * What to ask a mailbox for one month's payslip, surest first: the senders of the payslips already kept, their part after the @,
 * a word their subjects share, the usual words for pay, and the month as it may be written. All within the days such an email arrives.
 */
export function payslipQueries({ period, known }: Hunt, gmail: boolean): MailQuery[] {
  const since = `${period}-01`
  const days = { since, before: added(since, WINDOW_DAYS) }
  const senders = [...new Set(known.map(k => senderOf(k.from)))].filter(s => s.includes('@')).slice(0, MOST_SENDERS)
  const domains = [...new Set(senders.map(domainOf))].filter(d => d && !SHARED_DOMAINS.has(d))
  const word = stableWords(known.map(k => k.subject)).sort((a, b) => b.length - a.length)[0]
  const queries: MailQuery[] = [
    ...senders.map(from => ({ from, ...days })),
    ...domains.map(domain => ({ from: `@${domain}`, ...days })),
    ...(word && !PAY_WORDS.includes(word) ? [{ subject: word, ...days }] : []),
    { any: PAY_WORDS.map(subject => ({ subject })), ...days },
    { any: monthSpellings(period).map(text => ({ text })), ...days },
  ]
  if (gmail) {
    const slash = (date: string): string => date.replaceAll('-', '/')
    const from = senders.map(s => `from:${s}`)
    queries.push({ raw: `has:attachment after:${slash(added(since, -1))} before:${slash(days.before)} (${[...PAY_WORDS.map(w => `"${w}"`), ...from].join(' OR ')})` })
  }
  return queries
}

export interface Match {
  /** From a sender of the job's payslips, and named like them. Only these are ticked for the person. */
  likely: boolean
  /** Higher is nearer to what was asked for. */
  rank: number
  /** False when it names another month, or when nothing but its sender or a mention of the month speaks for it. */
  fits: boolean
}

/** How well an email found fits one month's payslip of a job, from its sender, subject and file names alone. */
export function matchOf({ from, subject, attachments }: MailHeader, { period, known }: Hunt): Match {
  const sender = senderOf(from)
  const sameSender = !!sender && known.some(k => senderOf(k.from) === sender)
  const domain = domainOf(sender)
  const sameDomain = !!domain && !SHARED_DOMAINS.has(domain) && known.some(k => domainOf(senderOf(k.from)) === domain)
  const subjects = new Set(known.filter(k => k.subject).map(k => shapeOf(k.subject)))
  const files = new Set(known.flatMap(k => k.files.map(shapeOf)))
  const pattern = subjects.has(shapeOf(subject)) || attachments.some(a => files.has(shapeOf(a)))
  const named = [subject, ...attachments].map(monthNamed).filter(m => m !== null)
  const said = `${subject} ${attachments.join(' ')}`.toLowerCase()
  const payWord = PAY_WORDS.some(w => said.includes(w))
  const thisMonth = !named.length || named.includes(period)
  return {
    likely: sameSender && pattern && thisMonth,
    rank: (sameSender ? 8 : 0) + (pattern ? 4 : 0) + (named.includes(period) ? 4 : 0) + (sameDomain ? 2 : 0) + (payWord ? 1 : 0) + (attachments.length ? 1 : 0),
    fits: thisMonth && (pattern || payWord || ((sameSender || sameDomain) && (attachments.length > 0 || named.includes(period)))),
  }
}

/** What someone typed to look for, in every place it may stand, and within a month when one is given. */
export function wordsQueries(words: string, month: string | null, gmail: boolean): MailQuery[] {
  const days = month ? { since: `${month}-01`, before: added(`${month}-01`, 32).slice(0, 8) + '01' } : {}
  const queries: MailQuery[] = [{ any: [{ from: words }, { subject: words }, { text: words }], ...days }]
  if (gmail) {
    const slash = (date: string): string => date.replaceAll('-', '/')
    queries.push({ raw: `${words}${days.since ? ` after:${slash(added(days.since, -1))} before:${slash(days.before)}` : ''}` })
  }
  return queries
}

const SECOND_LEVEL = new Set(['com', 'co', 'net', 'org', 'gov', 'edu', 'ac'])
/** The part of a server's name its owner registered, such as example.com.my for both mail.example.com.my and webmail.example.com.my. */
function siteOf(host: string): string {
  const labels = host.toLowerCase().split('.').filter(Boolean)
  const keep = labels.length >= 3 && labels.at(-1)!.length === 2 && SECOND_LEVEL.has(labels.at(-2)!) ? 3 : 2
  return labels.slice(-keep).join('.')
}
/** Whether a webmail page and a mail server belong to one owner, so a number from the page means something to the server. */
export const sameSite = (webmail: string, server: string): boolean => siteOf(webmail) === siteOf(server)

/** A sender someone asked to always pick up, with the words its subject must have when any are given. */
export interface PickRule { sender: string, words: string | null }

export function pickMatches({ sender, words }: PickRule, { from, subject }: Pick<MailHeader, 'from' | 'subject'>): boolean {
  if (senderOf(from) !== sender.toLowerCase()) return false
  const low = subject.toLowerCase()
  return (words ?? '').toLowerCase().split(/\s+/).filter(Boolean).every(w => low.includes(w))
}

/** The rule offered for a sender from the emails of theirs that were kept: the words all their subjects share, at most a few. */
export const pickFor = (sender: string, subjects: string[]): PickRule => ({ sender: sender.toLowerCase(), words: stableWords(subjects).slice(0, 4).join(' ') || null })
