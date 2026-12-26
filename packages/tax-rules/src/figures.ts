/** Checking and showing figures. Shared by `draft.ts` and `edits.ts`. */
export type Unit = 'rm' | 'percent'

const amount = (n: number): string => n.toLocaleString('en-MY', { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 })
export const showFigure = (unit: Unit, value: number): string => unit === 'rm' ? `RM ${amount(value)}` : `${value}%`
/** Also turns a per cent into hundredths of one. */
export const toSen = (rm: number): number => Number((rm * 100).toFixed(6))

/** Line breaks, curly quotes and dash styles differ between a PDF and what is copied from it. */
export const plain = (text: string): string => text.normalize('NFKC').replace(/\u00AD/g, '')
  .replace(/[‘’‛]/g, '\'').replace(/[“”‟]/g, '"').replace(/[‐-―−]/g, '-').replace(/\s+/g, ' ').trim()

export const NUMBER = /(?:(RM)\s*|(?<![\w.,]))(\d{1,3}(?:,\d{3})+|\d+)(\.\d+)?(?!\d|,\d{3}|\.\d)(?:\s*(million|juta)\b)?(?:\s*(%|per\s?cent\b|peratus\b))?/gi

export function hasFigure(quote: string, value: number, unit: Unit): boolean {
  for (const [, rm, whole = '', decimals = '', million, percent] of quote.matchAll(NUMBER)) {
    if (unit === 'rm' ? percent : rm || million) continue
    if (Number((Number(whole.replaceAll(',', '') + decimals) * (million ? 1_000_000 : 1)).toFixed(2)) === value) return true
  }
  return false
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
