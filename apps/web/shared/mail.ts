export type MailProblem = 'signIn' | 'unreachable' | 'ai' | 'failed'
export type MailWhat = 'pay' | 'insurance' | 'donation' | 'receipt' | 'tax'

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
