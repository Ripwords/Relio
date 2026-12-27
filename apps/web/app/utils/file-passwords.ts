import type { SavedPassword } from '~~/server/services/file-passwords'
import { day, plural } from './format'

type Shown = Pick<SavedPassword, 'savedOn' | 'lastUsedOn' | 'counted' | 'opens' | 'payslips' | 'from'>

const savedOn = (p: Shown): string => `Saved on ${day(p.savedOn)}`

/** What a saved password is for. One saved before its files were counted gets no number guessed for it. */
export function opensLine(p: Shown): string {
  if (p.opens) return `Opens ${p.counted ? '' : 'at least '}${plural(p.opens, p.payslips ? 'payslip' : 'file')}${p.from ? ` from ${p.from}` : ''}`
  if (!p.counted) return savedOn(p)
  return p.lastUsedOn ? 'No kept file needs it' : 'Not used yet'
}

/** The smaller line under it. Null when the first line already says all there is. */
export function usedLine(p: Shown): string | null {
  if (p.lastUsedOn) return `Last used ${day(p.lastUsedOn)}`
  return p.counted ? savedOn(p) : null
}

/** A person with many saved passwords gets the first five and a way to the rest, so Settings stays one page. Never a fold for one row. */
export function firstRows<T>(rows: T[], all: boolean): { rows: T[], more: number } {
  return all || rows.length <= 6 ? { rows, more: 0 } : { rows: rows.slice(0, 5), more: rows.length - 5 }
}
