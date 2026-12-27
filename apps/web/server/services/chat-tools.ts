import {
  claimants, filePremium, INSURED, PREMIUM_KINDS, type Claimant,
} from '@relio/tax-rules'
import type { ReliefResult } from '@relio/tax-engine'
import type { ToolExecutionOptions } from 'ai'
import { and, asc, eq } from 'drizzle-orm'
import { isError } from 'h3'
import { z } from 'zod/v4'
import type { Db } from '../../db/client'
import { claims, documentLinks, documents, people } from '../../db/schema'
import { CHECK_KINDS, ITEMS_TOLD, checksSummary, nothingFound, type ChecksResult, type Finding } from '../../shared/checks'
import { noIdeas, savingsTotal, type Savings } from '../../shared/savings'
import type { ClaimsResult, ClaimSuggestion, DocumentResult, Done, IncomeChange, IncomeResult, NewIncome, NotCounted, ToolProblem } from '../../shared/chat'
import { claimantsFor, claimHousehold } from '../../shared/claimants'
import { sideWorkOf } from '../../shared/side-work'
import { NEEDS_CHILD } from '../../shared/statements'
import { ReadingFailed } from '../lib/ai-service'
import type { AskModel } from '../lib/ask-model'
import { senFrom } from '../lib/receipt-text'
import { describeError } from '../utils/describe-error'
import { decryptText } from '../utils/encryption'
import type { WithMail } from '../lib/mail'
import type { BackupState } from './backup-status'
import { fetchEmails, findInEmail } from './chat-mail'
import { addClaim, checkClaimable, householdForClaims, type ClaimRow } from './claims'
import { refuse } from './common'
import type { Vault } from './documents'
import { suggestIncome, withdrawIncome } from './income-suggestions'
import type { ChildInYear } from './people'
import { readWithProvider } from './reading'
import { statementsOf } from './statements'
import { offReason, rulesOrRefuse } from './rules'
import { claimChoices, claimNames, yearView } from './year'
import { checkYear } from './year-checks'
import { savingsFor } from './year-savings'

export interface ToolContext {
  db: Db
  vault: Vault
  ask: AskModel
  personId: string
  chatId: string
  today: string
  /** The files attached in this chat, by ID. No other document can be reached. */
  files: ReadonlyMap<string, string>
  /** Claims whose cards are in this chat. */
  shown: Set<string>
  /** How the last backup went, asked only when a year is checked. Left out where there is no backup to ask about. */
  backup?: () => Promise<BackupState>
  /** How the person's mailboxes are reached. Left out where there is no mail to reach. */
  withMail?: WithMail
  /** The links to emails in this conversation, by the number that stands for each. The model is never given the links themselves. */
  links?: ReadonlyMap<number, string>
}

/** Insurance is split by rules, so it is never filed from an amount alone. */
const PREMIUMS_ONLY = ['LIFE_INSURANCE', 'INSURANCE_EDU_MEDICAL']
const MAX_LINES = 30
const MAX_TEXT = 20_000

const ringgit = (sen: number | null): string | null => (sen === null ? null : `RM ${(sen / 100).toFixed(2)}`)

function amountIn(text: string): number {
  const sen = senFrom(text)
  if (!sen) throw refuse(`"${text.slice(0, 20)}" is not an amount above zero. Write it in ringgit, like 1234.50.`)
  return sen
}

/**
 * `who`: who the line is for, said or the only one possible. Null for a relief that does not ask.
 * The only child today is not saved as the answer: there may be two by the time the claim is confirmed.
 */
function childFor(label: string, who: Claimant | null, childId: string | null, children: ChildInYear[]): string | null {
  if (childId && !children.some(c => c.id === childId)) throw refuse('That child is not recorded for this person.')
  if (who !== 'child') return null
  if (childId) return childId
  if (children.length > 1) throw refuse(`Which child is "${label}" for? ${children.map(c => `${c.name} (${c.id})`).join(', ')}.`)
  return null
}

/** Null when nobody was named and only one answer is possible today. It is not saved as if chosen: the claim is asked about if someone else is possible by the time it is confirmed. */
function claimantFor(label: string, given: Claimant | null, options: Claimant[]): Claimant | null {
  if (given && options.includes(given)) return given
  if (given === 'child') throw refuse('That child is not recorded for this relief.')
  if (given === 'spouse') throw refuse('Check the relief and your marital status on Year.')
  if (options.length === 1 && options[0]) {
    if (given) throw refuse(`This relief only covers ${options[0]}.`)
    return null
  }
  throw refuse(`Who is "${label}" for? This relief is for: ${options.join(', ')}.`)
}

const only = (options: Claimant[]): Claimant | null => (options.length === 1 ? options[0] ?? null : null)

type NewLine = Pick<ClaimRow, 'code' | 'amountSen' | 'claimant' | 'childId'> & { label: string, check: string | null, documentId: string | null }

const sameOrUnknown = (a: string | null, b: string | null): boolean => a === null || b === null || a === b
const sameText = (a: string | null, b: string): boolean => a?.trim().toLowerCase() === b.trim().toLowerCase()

/** Saves the lines as suggestions, all or none. A line already on record gives that claim instead of a second one. */
async function saveLines({ db, personId, shown }: ToolContext, year: number, lines: NewLine[], twinsAllowed: boolean): Promise<ClaimSuggestion[]> {
  const suggested = await db.transaction(async (tx) => {
    // Calls that run at the same time must see each other's claims. This lock still lets a document being read file its own.
    await tx.select({ id: people.id }).from(people).where(eq(people.id, personId)).for('no key update')
    const taken = new Map<string, string>()
    const result: ClaimSuggestion[] = []
    for (const { label, check, documentId, ...line } of lines) {
      const alike = and(eq(claims.personId, personId), eq(claims.year, year), eq(claims.code, line.code), eq(claims.amountSen, line.amountSen))
      const fields = { id: claims.id, claimant: claims.claimant, childId: claims.childId, note: claims.note }
      const known = documentId
        ? await tx.select(fields).from(claims)
            .innerJoin(documentLinks, and(eq(documentLinks.claimId, claims.id), eq(documentLinks.documentId, documentId)))
            .where(alike).orderBy(asc(claims.createdAt), asc(claims.id))
        : (await tx.select(fields).from(claims).where(and(alike, eq(claims.status, 'suggested'))).orderBy(asc(claims.createdAt), asc(claims.id)))
            .filter(c => sameText(c.note, label))
      const same = known.find((c) => {
        const by = taken.get(c.id)
        if (by !== undefined && (twinsAllowed || !sameText(by, label))) return false
        return sameOrUnknown(c.claimant, line.claimant) && sameOrUnknown(c.childId, line.childId)
      })
      const { id } = same ?? await addClaim(tx, { ...line, personId, year, note: label, status: 'suggested', documentIds: documentId ? [documentId] : [] })
      taken.set(id, label)
      result.push({ claimId: id, label, check })
    }
    return result
  })
  for (const { claimId } of suggested) shown.add(claimId)
  return suggested
}

const zYear = z.number().int().describe('The year of assessment: the year it was paid.')
const zLabel = z.string().trim().min(1).max(120).describe('What was paid for, in a few words, such as "Dental checkup".')
const zAmount = z.string().describe('In ringgit, digits only, such as "1234.50".')
const zFile = z.string().nullish().describe('The ID of the file in this conversation that proves it, if there is one.')
const zChild = z.string().nullish().describe('The ID of the child it is for, from look_at_year.')

const ClaimLines = z.object({
  year: zYear,
  claims: z.array(z.object({
    code: z.string().describe('The code of the relief, from the list.'),
    amount: zAmount,
    label: zLabel,
    claimant: z.enum(claimants).nullish().describe('Who it was for. Leave out when the person has not said.'),
    childId: zChild,
    documentId: zFile,
  })).min(1).max(MAX_LINES),
})

const PremiumLines = z.object({
  year: zYear,
  premiums: z.array(z.object({
    label: zLabel,
    kind: z.enum(PREMIUM_KINDS).describe('criticalIllness: critical illness cover with a price of its own, as a policy or as a rider on any policy. criticalIllnessPackage: only when critical illness and term life or personal accident cover are sold together at one price. waiver: a premium waiver rider. unsplit: one amount for several kinds of cover.'),
    insured: z.enum(INSURED).nullish().describe('Whose life or health is insured. Leave out when it is not known.'),
    amount: zAmount.describe('The full premium paid in the year, in ringgit, digits only, such as "1234.50". Never reduce it.'),
    childId: zChild,
    documentId: zFile,
  })).min(1).max(MAX_LINES),
})

const zMoney = z.string().nullish()
const zDay = z.string().describe('YYYY-MM-DD')
const IncomeInput = z.object({
  kind: z.enum(['source', 'rate', 'bonus', 'paid', 'cost', 'end', 'year']).describe('source: a new job, side work or other income, with everything known about it. rate: new monthly pay at a job already recorded. bonus: a one-off payment from a recorded job. paid, cost: money in, or a cost, for recorded side work or other income. end: a recorded income that ended. year: totals for a whole year of a recorded income, such as an EA form.'),
  sourceId: z.string().nullish().describe('The ID of the income it changes, from look_at_year. Needed for everything but source.'),
  source: z.enum(['job', 'side', 'other']).nullish().describe('For source: what sort of income.'),
  name: z.string().nullish().describe('For source: the employer, or what the income is.'),
  startDate: z.string().nullish().describe('For source: when it started, YYYY-MM-DD. Leave out if the person has not said, and the first payment is used.'),
  endDate: z.string().nullish().describe('For source: the last day, YYYY-MM-DD, if it has ended.'),
  isRegular: z.boolean().nullish().describe('For source, side work only: true when the work goes on, false when it was a one-off. Leave out if the person has not said.'),
  isBusiness: z.boolean().nullish().describe('For source, side work that goes on only. true only when the person themselves said it is a business, or that they freelance, do gig or delivery work, sell, or earn commission. false only when they said they do not treat it as a business. Leave out in every other case, and the person is asked: never work it out from the amounts or a registration. Work on a payroll, with payslips or an EA form, is not side work: add it as a job.'),
  pay: z.array(z.object({ from: zDay, amount: zAmount })).max(24).nullish().describe('For source, a job: monthly pay before deductions, one line from each date it changed. A promotion is a second line.'),
  bonuses: z.array(z.object({ date: zDay, amount: zAmount })).max(24).nullish().describe('For source, a job: bonuses.'),
  payments: z.array(z.object({ kind: z.enum(['paid', 'cost']), date: zDay, amount: zAmount, label: z.string().nullish() })).max(100).nullish()
    .describe('For source, not a job: separate payments and costs. Leave out when only a yearly total is known.'),
  date: z.string().nullish().describe('YYYY-MM-DD. For rate, bonus, paid, cost and end: when it happened.'),
  amount: zMoney.describe('In ringgit, digits only. For rate: the new monthly pay. For bonus, paid and cost: the amount.'),
  label: z.string().nullish().describe('For paid and cost: what it was, in a few words.'),
  year: z.number().int().nullish().describe('For year, and for source with a total: which year.'),
  total: zMoney.describe('For year: gross pay for a job, or income after costs for anything else. For source, not a job: income after costs in the year.'),
  pcb: zMoney.describe('For year, a job only: monthly tax deductions (PCB).'),
  epf: zMoney.describe('For year, a job only: the employee’s own EPF.'),
  socso: zMoney.describe('For year, a job only: the employee’s own SOCSO and EIS.'),
})

function need<T>(value: T | null | undefined, what: string): T {
  if (value === null || value === undefined || value === '') throw refuse(`${what} is missing.`)
  return value
}

/** Zero is a real figure here: no tax may have been taken from pay. */
function figureIn(text: string | null | undefined): number | null {
  if (!text) return null
  const sen = senFrom(text)
  if (sen === null) throw refuse(`"${text.slice(0, 20)}" is not an amount. Write it in ringgit, like 1234.50.`)
  return sen
}

const labelIn = (text: string | null | undefined): string | null => text?.trim() || null

function newIncome(input: z.output<typeof IncomeInput>): NewIncome {
  const pay = (input.pay ?? []).map(p => ({ from: p.from, monthlySen: amountIn(p.amount) })).sort((a, b) => a.from.localeCompare(b.from))
  const bonuses = (input.bonuses ?? []).map(b => ({ date: b.date, amountSen: amountIn(b.amount) }))
  const entries = (input.payments ?? []).map(p => ({ kind: p.kind, date: p.date, amountSen: amountIn(p.amount), label: labelIn(p.label) }))
  const totalSen = figureIn(input.total)
  const total = totalSen === null ? null : { year: need(input.year, 'The year of the total'), totalSen }
  const [first] = [...(pay.length ? pay.map(p => p.from) : bonuses.map(b => b.date)), ...entries.map(e => e.date)].sort()
  return {
    kind: 'source', source: need(input.source, 'The sort of income'), name: need(input.name, 'The name').trim(),
    startDate: need(input.startDate || first || (total && `${total.year}-01-01`), 'The start date'), endDate: input.endDate || null,
    isRegular: input.isRegular ?? null, isBusiness: input.isRegular === true ? input.isBusiness ?? null : null, pay, bonuses, entries, total,
  }
}

function changeFrom(input: z.output<typeof IncomeInput>): IncomeChange {
  if (input.kind === 'source') return newIncome(input)
  const sourceId = need(input.sourceId, 'The income')
  if (input.kind === 'end') return { kind: 'end', sourceId, date: need(input.date, 'The end date') }
  if (input.kind === 'year') {
    return {
      kind: 'year', sourceId, year: need(input.year, 'The year'),
      totalSen: figureIn(input.total), pcbSen: figureIn(input.pcb), epfSen: figureIn(input.epf), socsoSen: figureIn(input.socso),
    }
  }
  const { kind } = input
  const date = need(input.date, 'The date')
  const amountSen = amountIn(need(input.amount, 'The amount'))
  return kind === 'paid' || kind === 'cost'
    ? { kind: 'entry', sourceId, entry: { kind, date, amountSen, label: labelIn(input.label) } }
    : { kind, sourceId, date, amountSen }
}

const isId = (value: string): boolean => z.uuid().safeParse(value).success

const linesTold = ({ suggested, notCounted }: ClaimsResult) => ({
  waitingForThePerson: suggested,
  notCounted: notCounted.map(({ amountSen, ...n }) => ({ ...n, amount: ringgit(amountSen) })),
})

const flat = (list: ReliefResult[]): ReliefResult[] => list.flatMap(r => [r, ...flat(r.children)])

async function yearTold({ db, personId, today }: ToolContext, year: number) {
  const view = await yearView(db, personId, year, today)
  const { children } = claimHousehold(view.person, view.children)
  const possible = new Map(flat(view.possible.reliefs).map(r => [r.code, r]))
  const status = new Map(view.possible.claims.map(c => [c.id, c.status]))
  const off = new Set(view.off)
  return {
    year,
    rules: view.rules.status,
    form: view.formOpen ? `BE or B: it depends on whether the person says ${view.formOpen.name} is a business` : view.formBecause ? `B, because the person marked ${view.formBecause.name} as a business` : view.form,
    maritalStatus: view.person.maritalStatus,
    maritalStatusIs: view.person.maritalStatus === null ? 'not answered for this year'
      : view.person.maritalFrom === 'marriage' ? `not answered for this year: it follows from marrying in ${view.person.marriedSince}`
        : view.person.maritalFrom === 'later' ? `not answered for this year: it follows from being single (never married) in ${view.person.maritalFromYear}`
        : view.carriedFrom ? `carried from ${view.carriedFrom}, not checked for this year` : 'answered for this year',
    income: view.sources.map(s => ({
      sourceId: s.id, kind: s.kind, name: s.name, startDate: s.startDate, endDate: s.endDate, monthlyPay: ringgit(s.monthlySen),
      totalForYear: ringgit(s.sen), totalIs: s.basis,
      ...(s.kind === 'side' ? { workIs: { oneOff: 'a one-off', ongoing: 'ongoing work, not a business', business: 'a business', none: 'not answered yet: only the person can say how they are paid for it, on the Income page' }[sideWorkOf(s) ?? 'none'] } : {}),
      entered: { total: ringgit(s.figures.totalSen), pcb: ringgit(s.figures.pcbSen), epf: ringgit(s.figures.epfSen), socso: ringgit(s.figures.socsoSen) },
      payments: s.events.map(e => ({ kind: e.kind, label: e.label, date: e.date, amount: ringgit(e.amountSen), ...(e.documentId ? { from: 'a bank transfer the person accepted', documentId: e.documentId } : {}) })),
      ...(s.basis === 'entered' && s.entriesSen !== null && s.entriesSen !== s.sen ? { paymentsAddUpTo: ringgit(s.entriesSen), note: 'the total the person typed is used, not the payments' } : {}),
    })),
    moneyReceivedNotSorted: view.transfers.count
      ? { transfers: view.transfers.count, total: ringgit(view.transfers.sen), payers: view.transfers.payers, is: 'not income until the person says what it is on the Income page', largestPayer: view.transfers.largest?.payer ?? null }
      : null,
    children: children.map(c => ({ childId: c.id, name: c.name, birthDate: c.birthDate, education: c.education, sharePercent: c.shares[personId] ?? 0 })),
    claims: view.claims.map(c => ({
      claimId: c.id, code: c.code, name: c.name, label: c.note, amount: ringgit(c.amountSen), for: c.claimant, childId: c.childId,
      state: c.status === 'confirmed' ? 'confirmed' : 'waiting for the person to confirm', check: off.has(c.code) ? 'switched off in this year’s rules, so it counts for nothing' : c.claimantProblem ?? (c.unmet ? `not counted, because it counts only if ${c.unmet}` : status.get(c.id)), hasFile: c.documentIds.length > 0,
    })),
    estimatedFromPay: view.suggested.map(s => ({ code: s.code, name: s.name, amount: ringgit(s.amountSen) })),
    reliefs: flat(view.confirmed.reliefs).filter(r => !off.has(r.code)).map((r) => {
      const later = possible.get(r.code)
      return {
        code: r.code, name: r.name, automatic: r.automatic, limit: ringgit(r.capSen),
        countedNow: ringgit(r.allowedSen), countedOnceConfirmed: ringgit(later?.allowedSen ?? null),
        roomLeft: ringgit(r.leftSen), roomLeftOnceConfirmed: ringgit(later?.leftSen ?? null),
      }
    }),
    tax: { now: ringgit(view.confirmed.taxSen), onceConfirmed: ringgit(view.possible.taxSen), paidFromPay: ringgit(view.pcbSen), paidInInstalments: ringgit(view.instalmentsSen) },
    returnDue: view.dueOnline ?? view.due,
  }
}

/** The job and months a finding of missing payslips can be looked for in the mailbox, from where its button leads. */
function inEmail(kind: string, to: string): { sourceId: string, months: string[] } | null {
  const query = kind === 'missingPayslips' && to.startsWith('/emails?') ? new URLSearchParams(to.slice('/emails?'.length)) : null
  const sourceId = query?.get('job')
  const months = query?.get('months')?.split(',').filter(Boolean) ?? []
  return sourceId && months.length ? { sourceId, months } : null
}

/** What the model is told of a check: each finding with a few of the things it is about, and how many more there are. */
const findingsTold = (year: number, findings: Finding[]) => ({
  year,
  summary: findings.length ? checksSummary(findings) : nothingFound(year),
  findings: findings.map(({ kind, severity, title, detail, items, action }) => ({
    kind, severity, title, detail, about: items.slice(0, ITEMS_TOLD).map(i => i.label), more: Math.max(0, items.length - ITEMS_TOLD), solvedAt: action.label,
    ...(inEmail(kind, action.to) ? { canLookInEmail: inEmail(kind, action.to), offer: 'Offer in one sentence to look in their email for these payslips, with find_in_email. Do not ask for an upload.' } : {}),
  })),
  note: 'The page already lists every finding with its link, most urgent first. Do not repeat the list. Nothing was changed.',
})

/** The text cannot close its own tags, so what follows them is never taken for the app's words. */
const asData = (text: string): string => `<document>\n${text.replace(/<\s*\/?\s*document[^>]*>/gi, '').slice(0, MAX_TEXT)}\n</document>`

async function readFileFor(context: ToolContext, documentId: string): Promise<{ output: DocumentResult, told: unknown }> {
  const { db, vault, personId, files, ask, today, shown } = context
  const fileName = files.get(documentId)
  const rowNow = async () => {
    const [row] = await db.select().from(documents).where(and(eq(documents.id, documentId), eq(documents.personId, personId)))
    if (!row || row.binnedAt) throw refuse('That file is no longer here.')
    return row
  }
  if (fileName === undefined) throw refuse('That file is not part of this conversation.')
  await rowNow()
  const read = await readWithProvider(db, vault, documentId, ask, today)
  const row = await rowNow()

  const linked = await db.select({ id: claims.id, code: claims.code, amountSen: claims.amountSen, status: claims.status, note: claims.note }).from(claims)
    .innerJoin(documentLinks, and(eq(documentLinks.claimId, claims.id), eq(documentLinks.documentId, documentId)))
    .where(eq(claims.personId, personId)).orderBy(asc(claims.createdAt), asc(claims.id))
  const names = await claimNames(db, row.year)
  // The statement as it stands is the one source: the card on the page reads the same lines.
  const [statement] = await statementsOf(db, personId, { documentIds: [documentId] })
  const lines = statement?.lines ?? []
  // In the order the document lists them. Claims made together share a time, so theirs says nothing.
  const suggested = linked.filter(c => c.status === 'suggested').map((claim) => {
    const at = lines.findIndex(l => l.claimId === claim.id)
    const label = lines[at]?.label ?? claim.note ?? row.vendor ?? names.get(claim.code) ?? fileName
    return { at: at < 0 ? lines.length : at, claim: { claimId: claim.id, label, check: lines[at]?.check ?? null } }
  }).sort((a, b) => a.at - b.at).map((s): ClaimSuggestion => s.claim)
  for (const { claimId } of suggested) shown.add(claimId)
  const output: DocumentResult = {
    documentId, fileName, suggested,
    notCounted: statement
      ? lines.flatMap((l): NotCounted[] => l.state === 'notCounted' || l.state === 'wrong' ? [{ documentId, label: l.label, amountSen: l.amountSen, reason: l.reason ?? '', ask: l.ask }]
        // The part of a premium that goes under no relief is said too.
        : l.state === 'suggested' && l.reason && l.amountSen !== null && l.countsSen !== null && l.countsSen < l.amountSen ? [{ documentId, label: l.label, amountSen: l.amountSen - l.countsSen, reason: l.reason, ask: null }] : [])
      : read.unfiled,
  }
  const { pay } = read
  return {
    output,
    told: {
      filedUnder: row.year, kind: row.kind, issuedBy: row.vendor, date: row.documentDate, total: ringgit(row.totalSen),
      ...linesTold(output),
      ...(statement ? {
        statementLines: lines.map(l => ({ label: l.label, coverageTypePrinted: l.type, amount: ringgit(l.amountSen), state: l.state, why: l.reason, personMayChoose: l.choices.map(c => c.label) })),
        issuedToSomeoneElse: statement.pays === null ? false : statement.pays === 'ask' ? 'yes, and the card asks the person whether they pay for the policy: nothing is suggested until they answer there' : `yes, and the person answered ${statement.pays}`,
        note: 'The app decided each line from the coverage type printed. Never move a line to another relief yourself. The card under your reply shows every line that does not count with its reason and the way out, so do not repeat them: say in one sentence what the person needs to do.',
      } : {}),
      claimsFromThisFile: linked.map(c => ({ claimId: c.id, code: c.code, amount: ringgit(c.amountSen), state: c.status })),
      premiums: read.premiums.map(({ amountSen, ...p }) => ({ ...p, amount: ringgit(amountSen) })),
      pay: pay && {
        employer: pay.employer, form: pay.form, year: pay.year,
        total: ringgit(pay.totalSen), pcb: ringgit(pay.pcbSen), epf: ringgit(pay.epfSen), socso: ringgit(pay.socsoSen),
      },
      text: row.readText ? asData(decryptText(row.readText, vault.key)) : null,
    },
  }
}

interface Definition<I, O extends object> {
  description: string
  inputSchema: z.ZodType<I>
  run: (input: I) => Promise<{ output: O, told?: unknown }>
  /** What the model sees of this result in later messages. */
  later: (output: O) => unknown
}

const isProblem = (output: object): output is ToolProblem => 'problem' in output

function problemFrom(error: unknown): ToolProblem {
  if (error instanceof ReadingFailed) return { problem: error.message }
  if (isError(error) && error.statusCode < 500) return { problem: error.message }
  console.warn(`chat: a tool failed\n${describeError(error)}`)
  return { problem: 'Something went wrong. Nothing was changed.' }
}

/** The page is sent and the chat keeps only `output`. What the model needs beyond it lives as long as the reply. */
function define<I, O extends object>({ description, inputSchema, run, later }: Definition<I, O>) {
  const told = new Map<string, unknown>()
  return {
    description,
    inputSchema,
    async execute(input: I, { toolCallId, abortSignal }: ToolExecutionOptions<unknown>): Promise<O | ToolProblem> {
      abortSignal?.throwIfAborted()
      try {
        const result = await run(input)
        told.set(toolCallId, result.told ?? later(result.output))
        return result.output
      }
      catch (error) { return problemFrom(error) }
    },
    toModelOutput: ({ toolCallId, output }: { toolCallId: string, output: O | ToolProblem }) =>
      ({ type: 'text' as const, value: JSON.stringify(isProblem(output) ? output : told.get(toolCallId) ?? later(output)) }),
  }
}

export function chatTools(context: ToolContext) {
  const { db, vault, personId, chatId, files, shown } = context

  const checkFile = async (documentId: string | null | undefined): Promise<string | null> => {
    if (!documentId) return null
    if (!files.has(documentId)) throw refuse('That file is not part of this conversation.')
    const [row] = await db.select({ binnedAt: documents.binnedAt }).from(documents).where(and(eq(documents.id, documentId), eq(documents.personId, personId)))
    if (!row || row.binnedAt) throw refuse('That file is no longer here.')
    return documentId
  }

  return {
    look_at_year: define({
      description: 'Shows one year as the app works it out: income, children, claims, limits, room left and tax. Use it for every figure you mention.',
      inputSchema: z.object({ year: z.number().int() }),
      run: async ({ year }): Promise<{ output: Done, told: unknown }> => ({ told: await yearTold(context, year), output: { done: true } }),
      later: () => ({ note: 'These figures may have changed. Look again before you use them.' }),
    }),
    check_year: define({
      description: `Checks one year's records for problems, by fixed rules, and changes nothing: possible duplicate documents and claims, missing or disagreeing payslips, claims that do not count or are over a limit, receipts and suggestions still waiting, gaps in repeat bills and in income, and housekeeping such as an unfiled return, unread documents, email and backups. Use it when the person asks whether anything is wrong or missing, to check or review their year, about duplicates or missing payslips, and always before you say a year is ready to file. Leave out "only" to run every check.`,
      inputSchema: z.object({
        year: z.number().int(),
        only: z.array(z.enum(CHECK_KINDS)).nullish().describe('Only these checks, when the person asked about one thing. duplicateDocuments, duplicateClaims and payslipsDisagree for duplicates. missingPayslips, noPayslips, payslipFiguresMissing, payslipTotalsDiffer and payslipsNoJob for payslips.'),
      }),
      run: async ({ year, only }): Promise<{ output: ChecksResult, told: unknown }> => {
        const findings = await checkYear(db, personId, year, { today: context.today, backup: await context.backup?.(), ...(only?.length ? { only } : {}) })
        return {
          told: findingsTold(year, findings),
          output: { year, findings: findings.map(({ kind, severity, title, detail, action }) => ({ kind, severity, title, detail, action })) },
        }
      },
      later: ({ year, findings }) => ({ year, found: findings.map(f => f.title), note: 'These findings may have changed. Check again before you use them.' }),
    }),
    find_savings: define({
      description: 'Works out lawful ways to pay less tax for one year, each with the tax it saves as the app works it out: claims and bills already on record, reliefs with room left, top-ups such as PRS, extra EPF and SSPN, and for a couple a joint return, which of them should claim a child or a relief, and what is over a limit. It changes nothing. Use it when the person asks how to pay less tax, to optimise, what to buy or top up before the year ends, or whether to file jointly or separately.',
      inputSchema: z.object({ year: z.number().int() }),
      run: async ({ year }): Promise<{ output: Savings, told: unknown }> => {
        const output = await savingsFor(db, personId, year, context.today)
        return {
          output,
          told: {
            year,
            ideas: output.ideas.map(({ kind, title, detail, savesSen, needs, by, action }) => ({ kind, title, detail, saves: ringgit(savesSen), needs, by, doneAt: action.label })),
            together: savingsTotal(output) ?? (output.ideas.length ? null : output.notes[0] ?? noIdeas(year)),
            notes: output.notes,
            note: 'The page already lists every idea with its saving and link, most saved first. Do not repeat the list or add up savings yourself. Nothing was changed.',
          },
        }
      },
      later: ({ year, ideas }) => ({ year, ideas: ideas.map(i => i.title), note: 'These figures may have changed. Work them out again before you use them.' }),
    }),
    read_document: define({
      description: 'Reads a file attached in this conversation. It files what it finds as suggestions, and shows you the details and text.',
      inputSchema: z.object({ documentId: z.string() }),
      run: ({ documentId }) => readFileFor(context, documentId),
      later: ({ documentId, fileName, ...lines }) => ({ documentId, fileName, ...linesTold(lines), note: 'Read it again if you need its text.' }),
    }),
    suggest_claims: define({
      description: 'Puts claims in front of the person to confirm. Not for life, medical or education insurance: use suggest_premiums for those.',
      inputSchema: ClaimLines,
      run: async ({ year, claims: lines }): Promise<{ output: ClaimsResult }> => {
        const choices = new Map((await claimChoices(db, year)).map(r => [r.code, r]))
        const household = await householdForClaims(db, personId, year)
        const checked: NewLine[] = []
        const notCounted: NotCounted[] = []
        for (const { code, amount, label, claimant, childId, documentId } of lines) {
          if (PREMIUMS_ONLY.includes(code)) throw refuse('Insurance is filed one premium at a time. Use suggest_premiums.')
          await checkClaimable(db, year, code)
          const { options, reason } = claimantsFor(choices.get(code)?.claimants ?? null, household)
          if (reason) {
            notCounted.push({ year, label, amountSen: amountIn(amount), reason, ask: null })
            continue
          }
          const who = claimantFor(label, claimant ?? null, options)
          checked.push({
            code, label, check: null, claimant: who, amountSen: amountIn(amount), documentId: await checkFile(documentId),
            childId: childFor(label, who ?? only(options), childId ?? null, household.children),
          })
        }
        return { output: { suggested: await saveLines(context, year, checked, false), notCounted } }
      },
      later: linesTold,
    }),
    suggest_premiums: define({
      description: 'Files insurance premiums, one line for each kind of cover and insured person. The app decides which relief each belongs to and how much of it counts, and says what does not count. Give every premium in full.',
      inputSchema: PremiumLines,
      run: async ({ year, premiums }): Promise<{ output: ClaimsResult }> => {
        const rules = await rulesOrRefuse(db, year)
        const choices = new Map((await claimChoices(db, year)).map(r => [r.code, r]))
        const household = await householdForClaims(db, personId, year)
        const checked: NewLine[] = []
        const notCounted: NotCounted[] = []
        for (const { label, kind, insured, amount, childId, documentId } of premiums) {
          const amountSen = amountIn(amount)
          const file = await checkFile(documentId)
          const filed = filePremium(year, { kind, insured: insured ?? null, amountSen })
          // Education insurance counts only with the person's child as the beneficiary, so not without a child on record.
          if (filed.counts && kind === 'education' && !household.children.length) {
            notCounted.push({ year, label, amountSen, reason: NEEDS_CHILD, ask: null })
            continue
          }
          if (!filed.counts) {
            notCounted.push({ label, amountSen, reason: filed.reason, ask: filed.ask })
            continue
          }
          const off = offReason(rules, filed.code)
          if (off) {
            notCounted.push({ label, amountSen, reason: off, ask: null })
            continue
          }
          const rule = choices.get(filed.code)?.claimants ?? null
          const { options, reason } = claimantsFor(rule, household)
          if (reason) {
            notCounted.push({ year, label, amountSen, reason, ask: null })
            continue
          }
          const who = rule ? claimantFor(label, rule.find(c => c === insured) ?? null, options) : null
          checked.push({
            code: filed.code, amountSen: filed.amountSen, label, check: filed.check, documentId: file, claimant: who,
            childId: childFor(label, who ?? only(options), childId ?? null, household.children),
          })
          if (filed.amountSen < amountSen) notCounted.push({ label, amountSen: amountSen - filed.amountSen, reason: filed.reason, ask: null })
        }
        return { output: { suggested: await saveLines(context, year, checked, true), notCounted } }
      },
      later: linesTold,
    }),
    suggest_income: define({
      description: 'Puts one new income, or one change to a recorded income, in front of the person, who adds it or not. Call it once for each. Put everything known about a new income in one call, because it has no ID to change until the person adds it.',
      inputSchema: IncomeInput,
      run: async (input): Promise<{ output: IncomeResult }> => {
        const change = changeFrom(input)
        if (change.kind !== 'source' && !isId(change.sourceId)) throw refuse('That income is not recorded for this person.')
        return { output: { suggestionId: await suggestIncome(db, vault.key, { personId, chatId }, change) } }
      },
      later: ({ suggestionId }) => ({ suggestionId, note: 'Waiting for the person to add it. It is not in their income yet.' }),
    }),
    withdraw_suggestion: define({
      description: 'Takes back a claim or an income suggested in this conversation that is still waiting. Give its claimId or suggestionId.',
      inputSchema: z.object({ id: z.string() }),
      run: async ({ id }): Promise<{ output: Done }> => {
        const [claim] = shown.has(id)
          ? await db.delete(claims).where(and(eq(claims.id, id), eq(claims.personId, personId), eq(claims.status, 'suggested'))).returning({ id: claims.id })
          : []
        if (!claim && !(isId(id) && await withdrawIncome(db, chatId, id))) throw refuse('Only something suggested in this conversation and still waiting can be taken back.')
        return { output: { done: true } }
      },
      later: output => output,
    }),
    fetch_email: define({
      description: 'Fetches the email a pasted link points to from the person\'s own mailbox, keeps its files in Records and reads them. Use it at once whenever a message has an email link, written as [email link 1], with or without other words, such as "this is the missing May payslip, add it". Give each link as it is written. It also takes any other web address the person gives as a link to an email, and says when it is not one. It keeps only the emails the links point to, and says for each what it was read as, whether it was already in Records, whether a file needs a password, and for a payslip which months of that job still have none. No address is opened.',
      inputSchema: z.object({ links: z.array(z.string().max(2000)).min(1).max(10).describe('Each link as written in the message, such as "[email link 1]".') }),
      run: ({ links }) => fetchEmails(context, links),
      later: ({ links }) => ({ links: links.map(l => ({ link: l.link, ...(l.problem ? { notFetched: l.problem } : {}), emails: l.emails.map(e => ({ is: e.state === 'kept' ? 'kept in Records' : 'already in Records', readAs: e.readAs })) })), note: 'This may have changed. Look at the year again before you use it.' }),
    }),
    find_in_email: define({
      description: 'Searches every folder of the person\'s own mailboxes and shows what it found as a list with tick boxes and one Keep button. It keeps nothing itself. Use it when the person asks to find or get something from their email: "find my May payslip", "look in my email for the dentist\'s receipt", "the payslip is missing, get it", and after they accept your offer to look for missing payslips. For payslips give payslipMonths: the job and the months. For anything else give words, and the month if they said one.',
      inputSchema: z.object({
        words: z.string().max(200).nullish().describe('A sender, or a word or two from the subject. Not a link.'),
        month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).nullish().describe('YYYY-MM, when the person said which month the email is from.'),
        payslipMonths: z.object({
          sourceId: z.string().nullish().describe('The ID of the job, from look_at_year or check_year. Leave out when the person has only one job.'),
          months: z.array(z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/)).min(1).max(12).describe('The months the payslips are for, each as YYYY-MM.'),
        }).nullish().describe('To look for payslips of a job by the ones already kept. Use this and not words when a payslip is what is wanted.'),
      }),
      run: input => findInEmail(context, input),
      later: ({ looked, job }) => ({ found: looked.hits.length, ...(job ? { job: job.name, months: job.months } : {}), note: 'Nothing was kept by the search. The person may have kept some since: look at the year or check it again.' }),
    }),
  }
}
