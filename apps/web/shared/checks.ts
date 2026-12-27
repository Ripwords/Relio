/** Every check a year is put through, in the order of what it looks at. Each is worked out from the records alone. */
export const CHECK_KINDS = [
  'duplicateDocuments', 'duplicateClaims',
  'payslipsDisagree', 'missingPayslips', 'noPayslips', 'payslipFiguresMissing', 'payslipTotalsDiffer',
  'suggestionsWaiting', 'whoUnanswered', 'claimsNotCounted', 'overLimit', 'roomLeft', 'unclaimedReceipts', 'claimsWithoutDocument', 'couldBeFor', 'betterClaimedBySpouse',
  'repeatBillGap',
  'incomeAmountMissing', 'sideWorkUnsorted', 'eaMissing', 'jobEndedNoIncome', 'sideIncomeNoRecords', 'overlappingJobs',
  'questionsUnanswered', 'detailsCarried', 'notFiled', 'filedChanged', 'damagedFiles', 'documentsNotRead', 'mailboxProblem', 'backupLate',
] as const
export type CheckKind = typeof CHECK_KINDS[number]

/** `fix`: it changes the tax, or something is wrong. `look`: worth a look. `fyi`: nothing to do unless it surprises. */
export type Severity = 'fix' | 'look' | 'fyi'
export const SEVERITIES: readonly Severity[] = ['fix', 'look', 'fyi']

export interface FindingItem { type: 'document' | 'claim' | 'income', id: string, label: string }

export interface Finding {
  kind: CheckKind
  severity: Severity
  /** What it is, in eight words or fewer. */
  title: string
  /** One short sentence, with the numbers. */
  detail: string
  /** The documents, claims and incomes it is about. */
  items: FindingItem[]
  /** Where in the app it is solved. `year`: the year to open first, when that is not the year checked. */
  action: { label: string, to: string, year?: number }
}

/** What the chat page keeps of a finding: enough to show its row. */
export type ShownFinding = Pick<Finding, 'kind' | 'severity' | 'title' | 'detail' | 'action'>
export interface ChecksResult { year: number, findings: ShownFinding[] }

/** One row of a list of findings or ideas: what it is, one line about it, where it is solved, and an amount when it has one. */
export interface CheckRow { key: string, title: string, detail: string, to: string, /** The year to open first, when it is not the one in view. */ year?: number, amount?: string | null }
export interface CheckRowGroup { heading: string | null, rows: CheckRow[] }

/** The rows of a check, under what to do about them. */
export const checkRows = (findings: readonly ShownFinding[]): CheckRowGroup[] => checkGroups(findings).map(group => ({
  heading: group.heading,
  rows: group.findings.map((f, i): CheckRow => ({ key: `${f.kind}-${i}`, title: f.title, detail: f.detail, to: f.action.to, ...(f.action.year ? { year: f.action.year } : {}) })),
}))

/** The most documents, claims or incomes of one finding that are named to the model. The rest are counted. */
export const ITEMS_TOLD = 5

const order = (severity: Severity): number => SEVERITIES.indexOf(severity)
/** What to fix first, then what to look at, then what is only good to know, each in the order found. */
export const bySeverity = <T extends { severity: Severity }>(findings: readonly T[]): T[] =>
  [...findings].sort((a, b) => order(a.severity) - order(b.severity))

export const SEVERITY_HEADINGS: Record<Severity, string> = { fix: 'Fix first', look: 'Worth a look', fyi: 'Good to know' }

/** The findings under each heading, leaving out a heading with nothing under it. */
export function checkGroups<T extends { severity: Severity }>(findings: readonly T[]): { severity: Severity, heading: string, findings: T[] }[] {
  return SEVERITIES.map(severity => ({ severity, heading: SEVERITY_HEADINGS[severity], findings: findings.filter(f => f.severity === severity) }))
    .filter(group => group.findings.length)
}

/** How many there are of each, in a few words: "2 to fix · 3 to look at · 1 to know". */
export function checksSummary(findings: readonly { severity: Severity }[]): string {
  const words: Record<Severity, string> = { fix: 'to fix', look: 'to look at', fyi: 'to know' }
  return SEVERITIES.flatMap((severity) => {
    const count = findings.filter(f => f.severity === severity).length
    return count ? [`${count} ${words[severity]}`] : []
  }).join(' · ')
}

export const nothingFound = (year: number): string => `Nothing to fix for ${year}.`

/** What Home has a list, a line or a notice of its own for, whatever else is on it. */
const ON_HOME: readonly CheckKind[] = ['suggestionsWaiting', 'whoUnanswered', 'duplicateDocuments', 'unclaimedReceipts', 'roomLeft', 'documentsNotRead', 'notFiled', 'backupLate']
/** The check that says the same as each next step Home asks for. */
const NEXT_STEP: Record<string, CheckKind | undefined> = {
  payMissing: 'incomeAmountMissing', sideIncomeMissing: 'incomeAmountMissing', regularMissing: 'sideWorkUnsorted', eaMissing: 'eaMissing',
  checkDetails: 'detailsCarried', question: 'questionsUnanswered', file: 'notFiled', filedChanged: 'filedChanged',
}

/**
 * The findings Home does not already show, so no problem is on the page twice: what has a list or a notice there is left out,
 * and so is the one thing its next step asks for. A mailbox that cannot be signed in to has a notice; one that is only late has none.
 */
export function beyondHome<T extends Pick<Finding, 'kind' | 'severity'>>(findings: readonly T[], next: string): T[] {
  const shown = new Set<CheckKind>(ON_HOME)
  const asked = NEXT_STEP[next]
  if (asked) shown.add(asked)
  return findings.filter(f => !shown.has(f.kind) && !(f.kind === 'mailboxProblem' && f.severity === 'fix'))
}

const whole = new Intl.NumberFormat('en-MY', { maximumFractionDigits: 0 })
const exact = new Intl.NumberFormat('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
/** An amount as the pages write it: cents only when there are some. */
export const ringgit = (sen: number): string => `RM\u00A0${(sen % 100 ? exact : whole).format(Math.abs(sen) / 100)}`

const dayFormat = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
export const dayWords = (date: string): string => dayFormat.format(new Date(date.slice(0, 10)))

const list = new Intl.ListFormat('en-GB')
export const listed = (words: readonly string[]): string => list.format(words)
export const counted = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`
