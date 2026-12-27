import type { MailWhat } from '../../shared/mail'

export interface MailHeader { from: string, subject: string, attachments: string[] }

/** How a bank or e-wallet names a transfer between accounts. */
const RAIL = '(?:ibg|dft|duitnow|instant transfer|interbank giro|interbank|giro|rentas|tt|telegraphic transfer|funds? transfer|jompay)'
/**
 * A notice that money came in: a credit advice, or words that say an account was credited or something was received into it.
 * "Payment received" alone is what a shop says about money it was paid, so it needs an account, a wallet or a payer after it.
 */
const CREDIT = new RegExp(`\\b(?:${[
  'credit advice', 'credit notification', 'credit alert', 'nasihat kredit', 'makluman kredit', 'kredit masuk',
  `${RAIL}(?: \\w+)? credit`, 'credit to your (?:account|wallet)',
  '(?:has|have|was|were) been (?:successfully )?credited', 'credited (?:in)?to your (?:account|wallet)', 'telah dikreditkan', 'dikreditkan ke akaun',
  '(?:funds?|transfer|money|remittance) received', 'payment received (?:(?:in|into|to) your (?:account|wallet)|from)',
  'you(?:\'ve| have)? received (?:rm|myr|money|a (?:duitnow|transfer|payment)|funds?)',
  'incoming (?:transfer|funds?|payment|duitnow|remittance)', 'inward (?:transfer|remittance|ibg|giro|tt|telegraphic)',
  'remittance ?advice', 'payment advice', 'wang masuk', 'duit masuk', 'wang diterima', 'terima wang', 'pindahan masuk',
].join('|')})\\b`, 'i')
/** Money going out, a card, a statement, a loan or a reward: none of it is money someone paid the owner. */
const NOT_CREDIT = /\b(?:debit advice|debit alert|debit notification|didebitkan|you(?:'ve| have)? (?:transferred|paid|sent)|(?:payment|transfer|pindahan(?: wang)?|pembayaran) (?:is |was )?(?:successful|berjaya)|successful(?:ly)? (?:payment|transfer(?:red)?)|(?<!incoming )(?<!inward )(?:payment|transfer|transferred|paid) to|outgoing|credit card|kad kredit|card (?:transaction|spend|payment)|e-?statements?|statement of account|penyata|credit (?:limit|score|report)|loan|pinjaman|financing|pembiayaan|cashback|rewards?|points|top.?up|reload|tambah nilai)\b/i

/** First match wins, so what counts most for tax comes first. */
const SIGNS: [MailWhat, RegExp][] = [
  ['pay', /\b(pay\s?-?slips?|salary|payroll|slip gaji|gaji|penyata gaji|ea form|borang ea|form ea|cp8a|remuneration|commission statement)\b|工资|薪/i],
  ['tax', /\b(lhdn|hasil\.gov|income tax|cukai pendapatan|potongan cukai|cukai bulanan|monthly tax deductions?|mytax|e-?filing|cp500|zakat|kwsp|epf|perkeso|socso|sspn|ptptn|prs)\b/i],
  ['insurance', /\b(insurance|insurans|takaful|premium (?:paid|payment|statement|receipt|notice)|premium statement|policy statement|medical card)\b|保险/i],
  ['donation', /\b(donations?|derma|sumbangan|tax.exempt receipt|pelepasan cukai|tax.deductible)\b|捐/i],
  // Before receipts: "payment received from" is money coming in, and a receipt is money going out.
  ['credit', CREDIT],
  ['receipt', /\b(e-?receipts?|receipts?|resit|e-?invoices?|invoices?|invois|tax invoice|bill|bil|order (?:confirm\w*|complete\w*|receipt|summary|deliver\w*)|your order|purchase|payment (?:received|successful|confirm\w*|receipt)|paid|pembayaran|clinic|klinik|hospital|dental|pergigian|tuition|course fee|yuran|taska|tadika|childcare|gym|membership)\b|收据|发票/i],
]
const NOISE = /\b(otp|tac|one.time (?:pass|code)|verification code|password reset|unsubscribe confirmed|newsletter)\b/i

/**
 * Decided on this server from the sender, subject and file names, before anything is opened or sent anywhere.
 * Money received is recognised only when asked for with `credit`: most of it is not income, so the mailbox checks never collect it
 * by themselves and a bank's notice is added by hand. Without it, such an email is whatever the other signs make of it.
 */
/** A bank names its files without spaces, such as RemittanceAdvice-0012.pdf. */
const saidBy = ({ subject, attachments }: Pick<MailHeader, 'subject' | 'attachments'>): string =>
  `${subject}\n${attachments.join(' ').replace(/[_.]+/g, ' ').replace(/-+/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2')}`

/**
 * Whether an email reads like a bank's or e-wallet's notice of money received, whatever the mailbox checks do with such mail.
 * Someone who looks for one on purpose can keep it as that, and its sender is never offered to be picked up always: too many are not income.
 */
export const moneyReceived = (header: Pick<MailHeader, 'subject' | 'attachments'>): boolean => CREDIT.test(saidBy(header)) && !NOT_CREDIT.test(saidBy(header))

export function likelyTax({ from, subject, attachments }: MailHeader, { credit = false }: { credit?: boolean } = {}): MailWhat | null {
  const files = attachments.join(' ').replace(/[_.]+/g, ' ')
  if (!attachments.length && NOISE.test(subject)) return null
  const text = `${subject}\n${files}\n${from}`
  // A bank names its files without spaces, such as RemittanceAdvice-0012.pdf.
  const said = `${subject}\n${files.replace(/-+/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2')}`
  return SIGNS.find(([what, sign]) => what === 'credit' ? credit && sign.test(said) && !NOT_CREDIT.test(said) : sign.test(text))?.[0] ?? null
}
