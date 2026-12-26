const whole = new Intl.NumberFormat('en-MY', { maximumFractionDigits: 0 })
const exact = new Intl.NumberFormat('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

/** Cents only when there are some. */
export const rm = (sen: number): string => `${sen < 0 ? '−' : ''}RM ${(sen % 100 ? exact : whole).format(Math.abs(sen) / 100)}`
/** For estimates, where cents would claim too much. */
export const rmAbout = (sen: number): string => `${sen < 0 ? '−' : ''}RM ${whole.format(Math.round(Math.abs(sen) / 100))}`
export const plainAmount = (sen: number): string => exact.format(sen / 100)

/** What someone typed, in sen. Undefined when it is not an amount. */
export function senFromInput(text: string): number | null | undefined {
  const plain = text.replace(/^\s*RM/i, '').replace(/[,\s]/g, '')
  if (!plain) return null
  if (!/^\d{1,9}(\.\d{0,2})?$/.test(plain)) return undefined
  const [ringgit = '0', cents = ''] = plain.split('.')
  return Number(ringgit) * 100 + Number(cents.padEnd(2, '0'))
}

const dayFormat = new Intl.DateTimeFormat('en-MY', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
const shortDayFormat = new Intl.DateTimeFormat('en-MY', { day: 'numeric', month: 'short', timeZone: 'UTC' })
const monthFormat = new Intl.DateTimeFormat('en-MY', { month: 'long', year: 'numeric', timeZone: 'UTC' })
export const day = (date: string): string => dayFormat.format(new Date(date.slice(0, 10)))
export const shortDay = (date: string): string => shortDayFormat.format(new Date(date.slice(0, 10)))
export const month = (date: string): string => monthFormat.format(new Date(date.slice(0, 10)))
const monthNames = Array.from({ length: 12 }, (_, i) => new Intl.DateTimeFormat('en-MY', { month: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(2000, i, 1))))
/** "March", for 3. */
export const monthName = (month: number): string => monthNames[month - 1] ?? ''
export const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`
