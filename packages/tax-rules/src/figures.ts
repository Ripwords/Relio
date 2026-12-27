/** Checking and showing figures. */
export type Unit = 'rm' | 'percent'

const amount = (n: number): string => n.toLocaleString('en-MY', { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 })
export const showFigure = (unit: Unit, value: number): string => unit === 'rm' ? `RM ${amount(value)}` : `${value}%`
/** Also turns a per cent into hundredths of one. */
export const toSen = (rm: number): number => Number((rm * 100).toFixed(6))

/** Line breaks, curly quotes and dash styles differ between a PDF and what is copied from it. */
export const plain = (text: string): string => text.normalize('NFKC').replace(/\u00AD/g, '')
  .replace(/[‘’‛]/g, '\'').replace(/[“”‟]/g, '"').replace(/[‐-―−]/g, '-').replace(/\s+/g, ' ').trim()

/** Thousands are grouped with commas, with spaces, or not at all. */
const NUMBER = /(?:(RM)\s*|(?<![\w.,]))(\d{1,3}(?:,\d{3})+|\d{1,3}(?: \d{3})+|\d+)(\.\d+)?(?!\d|,\d{3}|\.\d)(?:\s*(million|juta)\b)?(?:\s*(%|per\s?cent\b|peratus\b))?/gi

/** One number as it stands in a text. */
export interface Figure {
  /** The words it was read from, with RM and per cent. */
  text: string
  /** Where those words start and end. */
  at: number
  end: number
  /** Only the digits, as they are written. */
  digits: string
  value: number
  rm: boolean
  percent: boolean
  million: boolean
  /** Bare digits that read as a year: no RM, no grouping, no decimals. */
  year: boolean
}

const numberOf = (digits: string): number => Number(digits.replace(/[, ]/g, ''))

/** Every number in a text that is already plain. */
export function figuresIn(text: string): Figure[] {
  return [...text.matchAll(NUMBER)].map((match) => {
    const [found, rm, whole = '', decimals = '', million, percent] = match
    const value = Number((numberOf(whole + decimals) * (million ? 1_000_000 : 1)).toFixed(2))
    const bare = !rm && !million && !percent && !decimals && /^\d+$/.test(whole)
    return {
      text: found, at: match.index, end: match.index + found.length, digits: whole + decimals, value,
      rm: Boolean(rm), percent: Boolean(percent), million: Boolean(million), year: bare && value >= 1900 && value <= 2100,
    }
  })
}

const counts = (f: Figure, unit: Unit): boolean => unit === 'rm' ? !f.percent && !f.year : !f.rm && !f.million

export const hasFigure = (quote: string, value: number, unit: Unit): boolean => figuresIn(quote).some(f => counts(f, unit) && f.value === value)

/**
 * A text with every number written one way, so 3,000 and 3 000 are the same and 3,000 and 30.00 are not.
 * Each starts with a letter and holds one for its point, so it stays apart once the punctuation around it is dropped.
 */
export function sameFigures(text: string): string {
  const from = plain(text)
  let out = ''
  let at = 0
  for (const f of figuresIn(from)) {
    const start = from.indexOf(f.digits, f.at)
    out += `${from.slice(at, start)} n${String(numberOf(f.digits)).replace('.', 'p')}`
    at = start + f.digits.length
  }
  return out + from.slice(at)
}

// ---- Rows and sentences

/** A text as the one line quotes are looked for in, and the places in it where a row of the text ends. */
export interface Source { text: string, breaks: number[] }

/** A line that ends a row closes on a figure or a mark. One that is only wrapped runs on into small letters. */
const ENDS_ROW = /[\d)\]%.:;]$/
const RUNS_ON = /^\p{Ll}/u

export function sourceOf(raw: string): Source {
  let text = ''
  let last = ''
  let blank = false
  const breaks: number[] = []
  for (const line of raw.split('\n')) {
    const piece = plain(line)
    if (!piece) {
      blank = true
      continue
    }
    if (text) {
      if (blank || (ENDS_ROW.test(last) && !RUNS_ON.test(piece))) breaks.push(text.length)
      text += ' '
    }
    text += piece
    last = piece
    blank = false
  }
  return { text, breaks }
}

/** After a full stop or a semicolon, but not after "No." or the number of a list. */
const SENTENCE = /(?<=[.;!?])(?<!(?:^|\s)\d{1,2}\.)(?<!\b(?:[Nn]os?|[Pp]aras?|[Ss]ec|[Cc]l|[Aa]rt|[Rr]eg|vs|etc)\.)\s+(?=[\p{Lu}\d"'(])/u

/** A plain quote cut into the rows and sentences it runs over. A figure and what it is for must be in the same one. */
export function passagesOf(quote: string, source: Source): string[] {
  const at = source.text.indexOf(quote)
  const cuts = at < 0 ? [] : source.breaks.filter(b => b > at && b < at + quote.length).map(b => b - at)
  const rows = [...cuts, quote.length].map((cut, i) => quote.slice(i ? (cuts[i - 1] ?? 0) + 1 : 0, cut))
  return rows.flatMap(row => row.split(SENTENCE)).map(part => part.trim()).filter(Boolean)
}

const MIN_LETTERS = 12
const MAX_QUOTE = 600

/** Why a quote proves nothing. `document` must already be plain. */
export function quoteProblem(words: string, document: string): string | null {
  const quote = plain(words)
  if ((quote.match(/\p{L}/gu) ?? []).length < MIN_LETTERS) return 'The quoted words are too short to show what the figure is for.'
  if (quote.length > MAX_QUOTE) return 'The quoted words are too long to check.'
  return document.includes(quote) ? null : 'The quoted words are not in the document.'
}
