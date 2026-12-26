import type { MailWhat } from '../../shared/mail'

export interface MailHeader { from: string, subject: string, attachments: string[] }

/** First match wins, so what counts most for tax comes first. */
const SIGNS: [MailWhat, RegExp][] = [
  ['pay', /\b(pay\s?-?slips?|salary|payroll|slip gaji|gaji|penyata gaji|ea form|borang ea|form ea|cp8a|remuneration|commission statement)\b|工资|薪/i],
  ['tax', /\b(lhdn|hasil\.gov|income tax|cukai pendapatan|potongan cukai|cukai bulanan|monthly tax deductions?|mytax|e-?filing|cp500|zakat|kwsp|epf|perkeso|socso|sspn|ptptn|prs)\b/i],
  ['insurance', /\b(insurance|insurans|takaful|premium (?:paid|payment|statement|receipt|notice)|premium statement|policy statement|medical card)\b|保险/i],
  ['donation', /\b(donations?|derma|sumbangan|tax.exempt receipt|pelepasan cukai|tax.deductible)\b|捐/i],
  ['receipt', /\b(e-?receipts?|receipts?|resit|e-?invoices?|invoices?|invois|tax invoice|bill|bil|order (?:confirm\w*|complete\w*|receipt|summary|deliver\w*)|your order|purchase|payment (?:received|successful|confirm\w*|receipt)|paid|pembayaran|clinic|klinik|hospital|dental|pergigian|tuition|course fee|yuran|taska|tadika|childcare|gym|membership)\b|收据|发票/i],
]
const NOISE = /\b(otp|one.time (?:pass|code)|verification code|password reset|unsubscribe confirmed|newsletter)\b/i

/** Decided on this server from the sender, subject and file names, before anything is opened or sent anywhere. */
export function likelyTax({ from, subject, attachments }: MailHeader): MailWhat | null {
  const files = attachments.join(' ').replace(/[_.]+/g, ' ')
  if (!attachments.length && NOISE.test(subject)) return null
  const text = `${subject}\n${files}\n${from}`
  return SIGNS.find(([, sign]) => sign.test(text))?.[0] ?? null
}
