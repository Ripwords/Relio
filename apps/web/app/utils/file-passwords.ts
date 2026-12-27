import type { SavedPassword } from '~~/server/services/file-passwords'
import { day, plural } from './format'

type Shown = Pick<SavedPassword, 'savedOn' | 'lastUsedOn' | 'counted' | 'opens' | 'payslips' | 'from'>

const savedOn = (p: Shown): string => `Saved on ${day(p.savedOn)}`

/** What a saved password is for. One saved before its files were counted gets no number guessed for it. */
export function opensLine(p: Shown): string {
  if (p.opens) return `Opens ${plural(p.opens, p.payslips ? 'payslip' : 'file')}${p.from ? ` from ${p.from}` : ''}${p.counted ? '' : ' or more'}`
  if (!p.counted) return savedOn(p)
  return p.lastUsedOn ? 'No kept file needs it' : 'Not used yet'
}

/** The smaller line under it. Null when the first line already says all there is. */
export function usedLine(p: Shown): string | null {
  if (p.lastUsedOn) return `Last used ${day(p.lastUsedOn)}`
  return p.counted ? savedOn(p) : null
}
