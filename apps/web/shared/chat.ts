import type { UIMessage } from 'ai'
import type { Looked, PickOffer } from '../server/services/mail-search'
import type { CheckKind, ChecksResult } from './checks'
import type { Savings } from './savings'
import type { Statement } from './statements'
import type { Suggested } from './suggestions'

export const CHAT_LIMITS = { characters: 4000, files: 10 } as const

/** A claim waiting for the person to confirm it. Its live state comes from `ChatView.claims`. */
export interface ClaimSuggestion {
  claimId: string
  /** What was paid for, in a few words. */
  label: string
  /** Something only the person can check, such as how long the policy runs. */
  check: string | null
}
export interface NotCounted { year?: number, /** The document it is a line of, when the live statement says it instead. */ documentId?: string, label: string, amountSen: number | null, reason: string, ask: string | null }

/** Money in or a cost, for side work and other income. */
export interface IncomeEntry { kind: 'paid' | 'cost', date: string, amountSen: number, label: string | null }
export interface NewIncome {
  kind: 'source'
  source: 'job' | 'side' | 'other'
  name: string
  startDate: string
  endDate: string | null
  /** Side work only. Null when the person has not said. */
  isRegular: boolean | null
  /** Ongoing side work only: whether the person said it is a business. Null or absent when they have not, and it is then asked. */
  isBusiness?: boolean | null
  /** Jobs: monthly pay from each date, so a promotion is a second line. */
  pay: { from: string, monthlySen: number }[]
  bonuses: { date: string, amountSen: number }[]
  /** Anything but a job: separate payments and costs, or one total after costs. */
  entries: IncomeEntry[]
  total: { year: number, totalSen: number } | null
}
export type IncomeChange =
  | NewIncome
  | { kind: 'rate' | 'bonus', sourceId: string, date: string, amountSen: number }
  | { kind: 'entry', sourceId: string, entry: IncomeEntry }
  | { kind: 'end', sourceId: string, date: string }
  | { kind: 'year', sourceId: string, year: number, totalSen: number | null, pcbSen: number | null, epfSen: number | null, socsoSen: number | null }

/** A tool that could not do what was asked says why, in words the person may see. */
export interface ToolProblem { problem: string }
export interface ClaimsResult { suggested: ClaimSuggestion[], notCounted: NotCounted[] }
export interface DocumentResult extends ClaimsResult { documentId: string, fileName: string }
export interface IncomeResult { suggestionId: string }
export interface Done { done: true }

/** One email a pasted link pointed to, as the chat fetched it. */
export interface FetchedEmail {
  /** The kept email, to undo by. Null when it was in Records before. */
  findId: string | null
  sender: string
  subject: string
  sentOn: string
  state: 'kept' | 'already'
  /** A file of it in Records. */
  documentId: string | null
  /** What its files were read as, in a line. */
  readAs: string
  /** Money received, which waits for the person to say what it is. */
  received: boolean
  /** A file needs its password before it can be read. */
  locked: boolean
}
export interface FetchedLink {
  /** What stands for the link, as the model named it. Never the link itself. */
  link: string
  /** Why it brought nothing, in a line. Null when it brought an email. */
  problem: string | null
  /** What solves it: connecting a mailbox, or entering a mailbox's password again. */
  action: 'connect' | 'password' | null
  emails: FetchedEmail[]
}
export interface FetchResult { links: FetchedLink[], /** Senders worth picking up from now on. */ offers: PickOffer[] }
/** What a search of the mailboxes found, for the person to tick. `job`: the months it was looked for as payslips. */
export interface FindResult { looked: Looked, job: { id: string, name: string, months: string[] } | null }

/** What each tool shows the page. A tool may give the model more than this. */
export type ChatTools = {
  look_at_year: { input: { year: number }, output: Done | ToolProblem }
  check_year: { input: { year: number, only?: CheckKind[] | null }, output: ChecksResult | ToolProblem }
  find_savings: { input: { year: number }, output: Savings | ToolProblem }
  read_document: { input: { documentId: string }, output: DocumentResult | ToolProblem }
  suggest_claims: { input: Record<string, unknown>, output: ClaimsResult | ToolProblem }
  suggest_premiums: { input: Record<string, unknown>, output: ClaimsResult | ToolProblem }
  suggest_income: { input: Record<string, unknown>, output: IncomeResult | ToolProblem }
  withdraw_suggestion: { input: { id: string }, output: Done | ToolProblem }
  fetch_email: { input: { links: string[] }, output: FetchResult | ToolProblem }
  find_in_email: { input: Record<string, unknown>, output: FindResult | ToolProblem }
}

export interface ChatMetadata {
  documents?: { id: string, fileName: string }[]
  /** The person pressed Stop. */
  stopped?: true
  /** Why the reply ended early, in words for the person. */
  problem?: string
}
export type ChatMessage = UIMessage<ChatMetadata, never, ChatTools>

export interface ChatSummary { id: string, title: string, updatedAt: string }
/** What confirming a waiting claim would change, counted after the waiting claims above it on the same card. */
export interface ClaimWorth {
  /** Tax it takes off, on the income recorded so far. */
  savesSen: number
  /** How much of it would count. Null for what is not a relief, such as zakat, or when no income is recorded to limit it. */
  countsSen: number | null
  /** How much would count without the claims above it. */
  aloneSen: number | null
  /** Why none of it would count, whatever the limit. */
  refused: string | null
}
export interface ClaimState {
  id: string, year: number, code: string, name: string, amountSen: number
  status: 'suggested' | 'confirmed'
  /** Null when it is confirmed, or when an answer is needed first. */
  worth: ClaimWorth | null
  /** Whether it looks right going by earlier confirmed claims, and why. Null once it is confirmed. */
  sorted: Suggested | null
}
export interface IncomeState {
  id: string
  status: 'open' | 'added' | 'dismissed'
  /** The name of the job or side income it changes. */
  sourceName: string
  change: IncomeChange
}
export interface ChatView {
  id: string
  messages: ChatMessage[]
  /** A reply is still being written, perhaps for another tab. */
  replying: boolean
  /** Only claims that still exist. One that is missing was removed. */
  claims: ClaimState[]
  incomes: IncomeState[]
  /** How the emails on this chat's cards stand now. One that is not here was never kept or set aside. */
  emails: EmailState[]
  /** The premium statements among this chat's files, as they stand now: their questions, and the lines that do not count. */
  statements: Statement[]
}
export interface EmailState { id: string, key: string, status: 'waiting' | 'kept' | 'aside', documentId: string | null }
export interface SendMessage {
  person: string, year: number, text: string, documentIds: string[]
  /** Answers the last message again, after a reply that failed or never came. */
  again?: boolean
}
