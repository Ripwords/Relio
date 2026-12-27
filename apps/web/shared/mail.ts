import { monthName } from './months'

export type MailProblem = 'signIn' | 'unreachable' | 'ai' | 'failed'
/** `credit`: a notice from a bank or e-wallet that money was received. */
export type MailWhat = 'pay' | 'insurance' | 'donation' | 'receipt' | 'tax' | 'credit'

const GOOGLE = 'imap.gmail.com'
export const domainOf = (address: string): string => address.split('@')[1]?.trim().toLowerCase() ?? ''
/** Google only accepts a password made for one app here, never the account's own. */
export const isGoogle = (host: string): boolean => host.trim().toLowerCase() === GOOGLE

/** The usual mail server for an address. Someone can type another one. */
export function usualHost(address: string): string {
  const domain = domainOf(address)
  if (!domain) return ''
  return domain === 'gmail.com' || domain === 'googlemail.com' ? GOOGLE : `mail.${domain}`
}

/** How far a year of older mail is, over every mailbox it was started for. */
export interface YearProgress { year: number, done: number, of: number, reachedOn: string | null }

export function yearLine({ year, done, of, reachedOn }: YearProgress): string {
  const reached = reachedOn?.startsWith(`${year}-`) ? `reached ${monthName(Number(reachedOn.slice(5, 7)))}` : null
  if (of > 1) return `${year}: ${done} of ${of} mailboxes done${reached && of - done === 1 ? `, the other ${reached}` : ''}`
  return `${year}: ${reached ?? 'started'}`
}
