import { CHAT_LIMITS, type ChatMessage, type ClaimState, type ClaimSuggestion, type FetchResult, type FindResult, type IncomeEntry, type IncomeState, type NewIncome, type NotCounted } from '../../shared/chat'
import type { ChecksResult } from '../../shared/checks'
import type { Savings } from '../../shared/savings'
import { day, plural, rm } from './format'

export interface Findings { claims: ClaimSuggestion[], notCounted: NotCounted[], /** The documents this reply read. */ documents: string[], incomes: string[], unread: string[], /** What each check of a year found, as it was then. */ checks: ChecksResult[], /** Ways to pay less tax, as worked out then. */ savings: Savings[], /** Emails fetched from links the person pasted. */ fetched: FetchResult[], /** What a search of the mailboxes found, for the person to tick. */ searches: FindResult[] }

const fileNames = (messages: ChatMessage[]): Map<string, string> => new Map(messages.flatMap(m => m.metadata?.documents ?? []).map(d => [d.id, d.fileName]))

/** The cards under each reply. Anything suggested again shows only where it came up last, so its buttons appear once. */
export function findingsOf(messages: ChatMessage[]): Map<string, Findings> {
  const names = fileNames(messages)
  const seen = new Set<string>()
  const first = (id: string): boolean => !seen.has(id) && !!seen.add(id)
  const all = new Map<string, Findings>()
  for (const message of messages.toReversed()) {
    const found: Findings = { claims: [], notCounted: [], documents: [], incomes: [], unread: [], checks: [], savings: [], fetched: [], searches: [] }
    for (const part of message.parts) {
      if (part.type === 'tool-suggest_income') {
        if (part.state === 'output-available' && !('problem' in part.output) && first(part.output.suggestionId)) found.incomes.push(part.output.suggestionId)
      }
      else if (part.type === 'tool-check_year') {
        if (part.state === 'output-available' && !('problem' in part.output)) found.checks.push(part.output)
      }
      else if (part.type === 'tool-find_savings') {
        if (part.state === 'output-available' && !('problem' in part.output)) found.savings.push(part.output)
      }
      else if (part.type === 'tool-fetch_email') {
        if (part.state !== 'output-available') continue
        if ('problem' in part.output) found.unread.push(part.output.problem)
        else found.fetched.push(part.output)
      }
      else if (part.type === 'tool-find_in_email') {
        if (part.state !== 'output-available') continue
        if ('problem' in part.output) found.unread.push(part.output.problem)
        else found.searches.push(part.output)
      }
      else if (part.type === 'tool-read_document' || part.type === 'tool-suggest_claims' || part.type === 'tool-suggest_premiums') {
        if (part.state !== 'output-available') continue
        if ('problem' in part.output) {
          if (part.type === 'tool-read_document') found.unread.push(`${names.get(part.input.documentId) ?? 'A document'}: ${part.output.problem}`)
          continue
        }
        if (part.type === 'tool-read_document') found.documents.push(part.output.documentId)
        found.claims.push(...part.output.suggested.filter(c => first(c.claimId)))
        found.notCounted.push(...part.output.notCounted.filter(n => !found.notCounted.some(o => o.label === n.label && o.amountSen === n.amountSen && o.reason === n.reason)))
      }
    }
    all.set(message.id, found)
  }
  return all
}

export const wordsIn = (message: ChatMessage): string => message.parts.flatMap(p => p.type === 'text' && p.text.trim() ? [p.text.trim()] : []).join('\n\n')

/** One quiet line about a reply that is still being written. */
export function workingOn(messages: ChatMessage[]): string {
  const last = messages.at(-1)
  const part = last?.role === 'assistant' ? last.parts.at(-1) : undefined
  if (part?.type === 'text') return 'Writing'
  if (!part || !('state' in part) || part.state === 'output-available' || part.state === 'output-error') return 'Thinking'
  switch (part.type) {
    case 'tool-read_document': return `Reading ${fileNames(messages).get(part.input?.documentId ?? '') ?? 'your document'}`
    case 'tool-look_at_year': return 'Checking your year'
    case 'tool-check_year': return 'Looking for anything to fix'
    case 'tool-find_savings': return 'Working out what would save tax'
    case 'tool-suggest_income': return 'Working out your income'
    case 'tool-suggest_claims':
    case 'tool-suggest_premiums': return 'Sorting what you paid'
    case 'tool-fetch_email': return 'Fetching the email from your mailbox'
    case 'tool-find_in_email': return 'Looking in your mailboxes'
    case 'tool-withdraw_suggestion': return 'Taking back a suggestion'
    default: return 'Thinking'
  }
}

/** Why less than the full amount would count, or null when all of it would. */
export function shortfall({ worth, amountSen }: Pick<ClaimState, 'worth' | 'amountSen'>): string | null {
  if (!worth) return null
  const { refused, countsSen, aloneSen } = worth
  if (refused) return `This would not count. ${refused}`
  if (countsSen === null || countsSen >= amountSen) return null
  const above = (aloneSen ?? 0) > countsSen
  if (countsSen <= 0) return above ? 'Nothing more would count. The claims above reach the limit.' : 'Nothing more would count. The limit is already reached.'
  return `${rm(countsSen)} of this would count. That reaches the limit${above ? ' with the claims above' : ''}.`
}

/** What confirming everything still waiting on a card takes off the tax, or null when that is nothing or not known. */
export function savingOf(open: ClaimState[]): string | null {
  const sen = open.reduce((n, s) => n + (s.worth?.savesSen ?? 0), 0)
  if (sen <= 0) return null
  return `Confirming ${open.length > 1 ? 'all of them' : 'it'} takes ${open.some(s => !s.worth) ? 'at least ' : ''}${rm(sen)} off your tax, on the income recorded so far.`
}

/** A check that several claims share is said once, above them. The rest stay with their claim. */
export function sharedChecks(waiting: Pick<ClaimSuggestion, 'label' | 'check'>[]): { check: string, text: string }[] {
  return [...new Set(waiting.flatMap(c => c.check ?? []))].flatMap((check) => {
    const labels = waiting.filter(c => c.check === check).map(c => c.label)
    if (labels.length < 2) return []
    return [{ check, text: labels.length === waiting.length ? check : `${new Intl.ListFormat('en-GB').format(labels)}: ${check}` }]
  })
}

export interface IncomeWords { title: string, lines: string[], entries: { summary: string, lines: string[] } | null }

const FEW = 3
const sourceKinds: Record<NewIncome['source'], string> = { job: 'job', side: 'side income', other: 'other income' }

const entryWords = ({ kind, date, amountSen, label }: IncomeEntry, inList = true): string =>
  `${[inList && kind === 'cost' ? 'Cost' : null, label].filter(Boolean).join(', ')}: ${rm(amountSen)} on ${day(date)}`.replace(/^: /, '')

function entriesSummary(entries: IncomeEntry[]): string {
  const costs = entries.filter(e => e.kind === 'cost').length
  const net = entries.reduce((sum, e) => sum + (e.kind === 'cost' ? -e.amountSen : e.amountSen), 0)
  const counts = [entries.length - costs ? plural(entries.length - costs, 'payment') : null, costs ? plural(costs, 'cost') : null].filter(Boolean).join(' and ')
  return `${counts}, ${rm(net)}${costs ? ' after costs' : ''}`
}

/** What adding this would write, line by line. */
export function incomeWords({ change, sourceName }: IncomeState): IncomeWords {
  const about = (what: string, ...lines: string[]): IncomeWords => ({ title: `${sourceName}, ${what}`, lines, entries: null })
  switch (change.kind) {
    case 'rate': return about('pay change', `${rm(change.amountSen)} a month from ${day(change.date)}`)
    case 'bonus': return about('bonus', `${rm(change.amountSen)} on ${day(change.date)}`)
    case 'end': return about('ended', `Last day ${day(change.date)}`)
    case 'entry': return about(change.entry.kind === 'cost' ? 'cost' : 'payment', entryWords(change.entry, false))
    case 'year': {
      const figures = [['Total', change.totalSen], ['PCB', change.pcbSen], ['EPF', change.epfSen], ['SOCSO and EIS', change.socsoSen]] as const
      return about(`figures for ${change.year}`, ...figures.flatMap(([name, sen]) => sen === null ? [] : [`${name} ${rm(sen)}`]))
    }
    case 'source': {
      const entries = change.entries.map(e => entryWords(e))
      const folded = entries.length > FEW
      return {
        ...about(
          sourceKinds[change.source],
          ...(change.pay.some(p => p.from === change.startDate) ? [] : [`Started ${day(change.startDate)}`]),
          ...(change.isRegular === null ? [] : [change.isRegular === false ? 'One-off work' : change.isBusiness == null ? 'Ongoing work' : change.isBusiness ? 'A business' : 'Ongoing work, not a business']),
          ...change.pay.map(p => `${rm(p.monthlySen)} a month from ${day(p.from)}`),
          ...change.bonuses.map(b => `Bonus ${rm(b.amountSen)} on ${day(b.date)}`),
          ...(folded ? [] : entries),
          ...(change.total ? [`${rm(change.total.totalSen)} in ${change.total.year}, after costs`] : []),
          ...(change.endDate ? [`Last day ${day(change.endDate)}`] : []),
        ),
        entries: folded ? { summary: entriesSummary(change.entries), lines: entries } : null,
      }
    }
  }
}

export function addFiles(files: File[]): { files: File[], problem: string | null } {
  const extra = files.length - CHAT_LIMITS.files
  return { files: files.slice(0, CHAT_LIMITS.files), problem: extra > 0 ? `A message can have up to ${CHAT_LIMITS.files} files. ${extra} ${extra === 1 ? 'was' : 'were'} left out.` : null }
}

const READABLE = /\.(jpe?g|png|hei[cf]|pdf)$/i
/** A photo or PDF, by its name or its type: a pasted screenshot may have only a type. */
export const readable = (file: Pick<File, 'name' | 'type'>): boolean => READABLE.test(file.name) || /^(image\/(jpeg|png|hei[cf])|application\/pdf)$/.test(file.type)
/** What to say about dropped or pasted files that cannot be read. The rest are attached. */
export function unreadable(files: Pick<File, 'name' | 'type'>[]): string | null {
  const names = files.filter(f => !readable(f)).map(f => f.name)
  return names.length ? `Only photos and PDFs can be read. Left out: ${names.join(', ')}.` : null
}

export function overLimit(text: string): string | null {
  const { length } = text.trim()
  const number = (n: number): string => n.toLocaleString('en-MY')
  return length > CHAT_LIMITS.characters ? `This is ${number(length)} characters. A message can have up to ${number(CHAT_LIMITS.characters)}.` : null
}

export function refusalText(status: number, body: unknown): string {
  const message = typeof body === 'object' && body !== null && 'statusMessage' in body ? body.statusMessage : null
  return typeof message === 'string' && message && status !== 500 ? message : 'Something went wrong. Try again.'
}

type Random = Pick<Crypto, 'getRandomValues'> & Partial<Pick<Crypto, 'randomUUID'>>
/** Browsers leave out `randomUUID` when the app is opened over plain http on a home network. */
export function newId(random: Random = crypto): string {
  if (random.randomUUID) return random.randomUUID()
  const bytes = Array.from(random.getRandomValues(new Uint8Array(16)), (b, i) => i === 6 ? (b & 0x0F) | 0x40 : i === 8 ? (b & 0x3F) | 0x80 : b)
  return bytes.map(b => b.toString(16).padStart(2, '0')).join('').replace(/^(.{8})(.{4})(.{4})(.{4})/, '$1-$2-$3-$4-')
}

const malaysianDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kuala_Lumpur' })
export const chatDay = (instant: string): string => day(malaysianDay.format(new Date(instant)))
