import { issuerKey } from './issuer'
import type { RecordKind } from './records'

/** A figure a document can be proof for: a payment or a cost of an income, or a claim. */
export interface Figure {
  id: string
  kind: 'paid' | 'cost' | 'claim'
  amountSen: number
  /** The day of a payment or cost. A claim has none. */
  date: string | null
  /** The tax year it counts in. */
  year: number
  /** What the person wrote on it: a payment's label, a claim's note. */
  label: string | null
  /** Who it is from besides the label, such as the name of the income. */
  names: readonly string[]
}

/** A document as the matching sees it. Nothing here is decided by a model: these are the fields kept from its reading. */
export interface Paper {
  id: string
  kind: RecordKind | null
  totalSen: number | null
  date: string | null
  /** The tax year it is filed under. */
  year: number
  vendor: string | null
  /** Everything on it that can carry an invoice or reference number: its file name, its reference, the text read inside. */
  text: string
  /** Already proof for another figure of the same family, so it is offered and never linked by itself. */
  used: boolean
}

export interface Match {
  /** The one document that is certainly its proof. Null when there is none, or more than one. */
  auto: string | null
  /** What may be its proof, likeliest first. The person links one with a press. Empty when one was certain. */
  possible: string[]
}

const DAY = 86_400_000
/** Whole days from `from` to `to`. */
const days = (from: string, to: string): number => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY)

/** An invoice is paid on its day or within this many days after. */
export const PAID_WITHIN = 90
/** A receipt for a cost is dated within this many days of it. */
export const COST_WITHIN = 3

/**
 * The numbers in a text that can name one invoice: runs of four or more digits. A year says nothing, and neither does a short number,
 * which too many documents share.
 */
export function numbersIn(text: string | null | undefined): string[] {
  return [...new Set((text ?? '').match(/\d+/g) ?? [])].filter(run => run.length >= 4 && !/^(?:19|20)\d\d$/.test(run))
}

/** Whether a document of this kind can be proof for such a figure: `yes`, `maybe` when nobody has said what it is, or `no`. */
function fits(figure: Figure, paper: Paper): 'yes' | 'maybe' | 'no' {
  if (paper.kind === null || paper.kind === 'other') return 'maybe'
  // A notice of money received becomes a payment of its own under Money received, so it is never matched to one typed by hand.
  return paper.kind === (figure.kind === 'paid' ? 'income' : 'receipt') ? 'yes' : 'no'
}

/** Whether the document's day fits the figure's: an invoice before its payment, a receipt beside its cost, a claim's receipt in its year. */
function near(figure: Figure, paper: Paper): boolean {
  if (figure.kind === 'claim') return paper.year === figure.year
  if (!figure.date || !paper.date) return false
  const after = days(paper.date, figure.date)
  return figure.kind === 'paid' ? after >= 0 && after <= PAID_WITHIN : Math.abs(after) <= COST_WITHIN
}

/** A number can name a document dated further away than the window, but not one from another time altogether. */
function sameTime(figure: Figure, paper: Paper): boolean {
  if (figure.kind === 'claim') return paper.year === figure.year
  if (!figure.date || !paper.date) return true
  const after = days(paper.date, figure.date)
  return after >= -31 && after <= 366
}

/** Whether the figure names who the document is from: in its label, or as the name of its income. */
function samePayer(figure: Figure, paper: Paper): boolean {
  const key = issuerKey(paper.vendor)
  if (!key || key.length < 3) return false
  return [figure.label, ...figure.names].some((text) => {
    const said = issuerKey(text)
    return !!said && (said === key || ` ${said} `.includes(` ${key} `))
  })
}

/** Whether a number the person wrote on the figure is printed on the document. The figure's own amount is not such a number. */
function sameNumber(figure: Figure, paper: Paper): boolean {
  const amount = [String(figure.amountSen), String(Math.floor(figure.amountSen / 100))]
  const wanted = numbersIn(figure.label).filter(n => !amount.includes(n))
  if (!wanted.length) return false
  const printed = new Set(numbersIn(paper.text))
  return wanted.some(n => printed.has(n))
}

/** 1: the amount and a number agree. 2: the amount, the day and who it is from agree. 3: only the amount and the day. 0: not its proof. */
function tier(figure: Figure, paper: Paper): 0 | 1 | 2 | 3 {
  // To the sen: a document for another amount proves another figure.
  if (paper.totalSen === null || paper.totalSen !== figure.amountSen) return 0
  const fit = fits(figure, paper)
  if (fit === 'no') return 0
  if (fit === 'yes' && sameNumber(figure, paper) && sameTime(figure, paper)) return 1
  if (!near(figure, paper)) return 0
  return fit === 'yes' && samePayer(figure, paper) ? 2 : 3
}

/**
 * For each figure that has no document: the one document that is certainly its proof, or the ones that may be.
 * Certain is one document alone whose amount and number agree, or failing any such, one alone whose amount, day and payer agree.
 * A number beats a neighbour with the same amount. Two that are equally good are both only offered, and so is a document that
 * would be the certain proof of two figures, or that is already proof for another. A pair in `refused` is never linked or offered.
 */
export function matchProof(figures: readonly Figure[], papers: readonly Paper[], refused: ReadonlySet<string> = new Set()): Map<string, Match> {
  const found = figures.map((figure) => {
    const ranked = papers.flatMap((paper) => {
      if (refused.has(`${figure.id} ${paper.id}`)) return []
      const rank = tier(figure, paper)
      const apart = figure.date && paper.date ? Math.abs(days(paper.date, figure.date)) : 9999
      return rank ? [{ paper, rank, apart }] : []
    }).sort((a, b) => a.rank - b.rank || a.apart - b.apart || a.paper.id.localeCompare(b.paper.id))
    const best = ranked.filter(r => r.rank === ranked[0]?.rank)
    const [only, ...more] = best
    const sure = only && !more.length && only.rank < 3 && !only.paper.used ? only.paper.id : null
    return { figure, ranked, sure }
  })
  const wanted = new Map<string, number>()
  for (const { sure } of found) if (sure) wanted.set(sure, (wanted.get(sure) ?? 0) + 1)
  return new Map(found.map(({ figure, ranked, sure }) => {
    const auto = sure && wanted.get(sure) === 1 ? sure : null
    return [figure.id, { auto, possible: auto ? [] : ranked.map(r => r.paper.id) }]
  }))
}
