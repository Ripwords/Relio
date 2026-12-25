const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, mac: 3, apr: 4, may: 5, mei: 5, jun: 6, jul: 7, aug: 8, ogo: 8, ogos: 8,
  sep: 9, oct: 10, okt: 10, nov: 11, dec: 12, dis: 12,
}

/** Null unless the day exists. */
export function realDate(year: number, month: number, day: number): string | null {
  const date = new Date(Date.UTC(year, month - 1, day))
  const same = date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
  return same ? date.toISOString().slice(0, 10) : null
}

function dateIn(text: string, today: string): string | null {
  const found: { at: number, date: string | null }[] = []
  for (const m of text.matchAll(/\b(20\d{2})-(\d{2})-(\d{2})\b/g)) found.push({ at: m.index, date: realDate(+m[1]!, +m[2]!, +m[3]!) })
  for (const m of text.matchAll(/\b(\d{1,2})([/.-])(\d{1,2})\2(20\d{2})\b/g)) found.push({ at: m.index, date: realDate(+m[4]!, +m[3]!, +m[1]!) })
  for (const m of text.matchAll(/\b(\d{1,2})[ -]([A-Za-z]{3,9})[ ,-]+(20\d{2})\b/g)) {
    const word = m[2]!.toLowerCase()
    const month = MONTHS[word] ?? MONTHS[word.slice(0, 3)]
    if (month) found.push({ at: m.index, date: realDate(+m[3]!, month, +m[1]!) })
  }
  return found.sort((a, b) => a.at - b.at).find(f => f.date !== null && f.date <= today)?.date ?? null
}

/** "1,234.50" in sen. Null for anything that is not a plain amount. */
export function senFrom(amount: string): number | null {
  const plain = amount.replaceAll(',', '').trim()
  if (!/^\d{1,9}(\.\d{1,2})?$/.test(plain)) return null
  const [ringgit = '0', cents = ''] = plain.split('.')
  return Number(ringgit) * 100 + Number(cents.padEnd(2, '0'))
}

const AMOUNT = /(?:RM|MYR)?\s*(\d{1,3}(?:,\d{3})+\.\d{2}|\d+\.\d{2})(?!\d)/i
const TOTAL = /\b(grand total|total payable|amount due|total amount|nett? total|jumlah(?: besar)?|total)\b/i
const NOT_TOTAL = /sub-?\s?total|total\s+(?:items?|qty|quantity|tax|sst|gst|discount|savings?|saved|excl)|jumlah\s+(?:cukai|kecil|diskaun)/i
const FOREIGN = /\b(?:USD|SGD|EUR|GBP|AUD|IDR|THB|JPY|CNY)\b|[$€£¥]/i

function totalIn(text: string): number | null {
  const lines = text.split(/\r?\n/)
  let best: { rank: number, sen: number } | null = null
  lines.forEach((line, i) => {
    const label = NOT_TOTAL.test(line) ? null : TOTAL.exec(line)
    if (!label) return
    const after = line.slice(label.index + label[0].length)
    const next = lines[i + 1] ?? ''
    // The amount is on the label's line, or alone on the next one.
    const source = AMOUNT.test(after) ? after : /^\s*(?:RM|MYR)?\s*[\d,]+\.\d{2}\s*$/i.test(next) ? next : null
    if (!source || FOREIGN.test(source)) return
    const sen = senFrom(AMOUNT.exec(source)?.[1] ?? '')
    const rank = /^(total|jumlah)$/i.test(label[0]) ? 1 : 2
    if (sen && (!best || rank >= best.rank)) best = { rank, sen }
  })
  return (best as { sen: number } | null)?.sen ?? null
}

/** Best guesses for the form. The person sees and confirms them. */
export const receiptDetails = (text: string, today: string): { totalSen: number | null, documentDate: string | null } =>
  ({ totalSen: totalIn(text), documentDate: dateIn(text, today) })

/** The code on an e-Invoice is a link to LHDN's own copy. Anything else in a QR code is ignored. */
export function invoiceUrlIn(codes: string[]): string | null {
  return codes.find((code) => {
    if (!URL.canParse(code)) return false
    const url = new URL(code)
    return url.protocol === 'https:' && url.host === 'myinvois.hasil.gov.my' && !url.username && !url.password && /^\/[^/]+\/share\/[^/]+$/.test(url.pathname)
  }) ?? null
}
