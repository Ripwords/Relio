import { receiptDetails, senFrom } from './receipt-text'

/** What a bank's notice says about one payment into an account. Anything it does not print is null: nothing is guessed. */
export interface CreditRead {
  amountSen: number | null
  creditedOn: string | null
  /** Who sent the money, as printed. */
  payer: string | null
  reference: string | null
  /** Of the account the money went into. The whole number is never kept. */
  accountLast4: string | null
}

/** Words only a notice of money received uses. */
const ADVICE = /\b(?:credit advice|credit notification|nasihat kredit|makluman kredit|(?:has|have|was|were) been (?:successfully )?credited|credited (?:in)?to your|telah dikreditkan|dikreditkan ke akaun|you(?:'ve| have)? received (?:rm|myr)|wang masuk|duit masuk|incoming (?:transfer|funds?)|inward (?:remittance|transfer)|funds? received)\b/i
/** Money going out, or a document that only mentions an account being credited. */
const NOT_ADVICE = /\b(?:debit advice|(?:has|have|was|were) been debited|didebitkan|you(?:'ve| have)? (?:transferred|paid|sent)|pay\s?-?slip|slip gaji|net pay|gaji bersih|tax invoice|e-?invoice|statement of account|penyata akaun)\b/i

const MONEY = /(?:MYR|RM)[ \t]*(\d{1,3}(?:,\d{3})+\.\d{2}|\d+\.\d{2})(?!\d)/gi
const FOREIGN = /\b(?:USD|SGD|EUR|GBP|AUD|IDR|THB|JPY|CNY|HKD|INR)\b|[$€£¥]/i

/** An account number after the word for one, with any digits already hidden. The label and what separates it from the number are kept. */
const ACCOUNT = /(\b(?:account|acct|acc|a\/c|akaun)\b\.?(?:[ \t]*(?:no|number|num|nombor)\b\.?|[ \t]*#)?(?:[ \t]+anda)?[ \t]*[:\-–]?[ \t]*\n?[ \t]*)((?:[\dxX*•][ -]?){5,23}[\dxX*•])(?![\d/])/gi
const digitsOf = (number: string): string => number.replace(/\D/g, '')

/** Every account number in a text with only its last four digits left, so a whole one is never stored or shown. */
export function maskAccounts(text: string): string {
  return text.replace(ACCOUNT, (all, label: string, number: string) => {
    const digits = digitsOf(number)
    return digits.length < 4 ? all : `${label}•••• ${digits.slice(-4)}`
  })
}

/** The value printed after a label: on its line, or alone on the next one. */
function labelled(text: string, labels: readonly string[]): string | null {
  for (const label of labels) {
    const found = new RegExp(`(?:^|\\n|[.;][ \\t]+)[ \\t]*${label}[ \\t]*(?:[:\\-–][ \\t]*\\n?|\\n|[ \\t]+)[ \\t]*([^\\n]+)`, 'i').exec(text)
    const value = found?.[1]?.trim()
    if (value) return value
  }
  return null
}

const PAYER_LABELS = ['originator name', 'payer name', 'sender name', 'remitter name', 'ordering customer', 'nama pengirim', 'received from', 'paid by', 'payer', 'originator', 'sender', 'remitter', 'pengirim']
const REFERENCE_LABELS = ['reference no\\.?', 'reference number', 'ref\\.? no\\.?', 'payment reference', 'recipient reference', 'transaction reference', 'reference', 'rujukan', 'other payment details', 'payment details', 'transaction description', 'description', 'butiran', 'remarks']
const AMOUNT_LABELS = ['transaction amount', 'credit amount', 'transfer amount', 'payment amount', 'amount credited', 'amount', 'amaun', 'jumlah']
const DATE_LABELS = ['value date', 'credit date', 'date credited', 'transaction date', 'payment date', 'effective date', 'tarikh nilai', 'tarikh transaksi', 'tarikh kredit', 'tarikh', 'date']

/** A name, and never an account, a number or the owner themselves. */
function nameIn(value: string | null): string | null {
  const name = value?.replace(/\s+/g, ' ').replace(/[ \t]*[:\-–][ \t]*$/, '').trim().slice(0, 120) ?? ''
  if (!name || !/\p{L}{2}/u.test(name) || /^(?:account|acct|a\/c|akaun|no\b|your|anda|the\b|name\b)/i.test(name)) return null
  return name
}

function payerIn(text: string): string | null {
  const printed = nameIn(labelled(text, PAYER_LABELS))
  if (printed) return printed
  const said = /\b(?:from|daripada|dari)[ \t]+([^\n]+?)(?=[ \t]+(?:via|on|pada|ke akaun|to your|into your|melalui|ref|reference)\b|[.,;\n]|$)/i.exec(text)
  return nameIn(said?.[1] ?? null)
}

function amountIn(text: string): number | null {
  const printed = labelled(text, AMOUNT_LABELS)
  if (printed) {
    if (FOREIGN.test(printed)) return null
    const sen = senFrom(/^(?:MYR|RM)?[ \t]*([\d,]+\.\d{2})(?!\d)/i.exec(printed)?.[1] ?? '')
    if (sen) return sen
  }
  const said = /amounting to[ \t]+(?:MYR|RM)[ \t]*([\d,]+\.\d{2})/i.exec(text)
    ?? /(?:received|wang masuk|duit masuk|terima|dikreditkan)[^.\n\d]{0,20}?(?:MYR|RM)[ \t]*([\d,]+\.\d{2})/i.exec(text)
    ?? /(?:MYR|RM)[ \t]*([\d,]+\.\d{2})[^.\n]{0,40}?(?:credited|dikreditkan|received|diterima)/i.exec(text)
  const sen = senFrom(said?.[1] ?? '')
  if (sen) return sen
  // One amount in ringgit, however often it is repeated, is the amount. Several different ones say nothing.
  const all = new Set([...text.matchAll(MONEY)].map(m => senFrom(m[1] ?? '')))
  const [only] = [...all]
  return all.size === 1 && only ? only : null
}

function dateIn(text: string, today: string): string | null {
  const on = (part: string | null | undefined): string | null => part ? receiptDetails(part.slice(0, 40), today).documentDate : null
  return on(labelled(text, DATE_LABELS))
    ?? on(/(?:credited|dikreditkan|received|diterima|masuk)[^\n]{0,160}?\b(?:on|pada)[ \t]+([^\n]+)/i.exec(text)?.[1])
    ?? receiptDetails(text, today).documentDate
}

/** The account the money went into: the first one that is not said to be the sender's. */
function accountIn(text: string): string | null {
  for (const found of text.matchAll(ACCOUNT)) {
    const before = text.slice(Math.max(0, found.index - 24), found.index)
    const digits = digitsOf(found[2] ?? '')
    if (digits.length >= 4 && !/(?:originator|payer|sender|remitter|pengirim|from)[ \t]*$/i.test(before)) return digits.slice(-4)
  }
  return null
}

/**
 * What a text says about money received, read by rules on this server. Null when it is not a notice of money received.
 * `known` is for an email that was already picked out as one by its subject: whatever can be read is read, and the rest is left empty.
 */
export function creditIn(text: string, today: string, known = false): CreditRead | null {
  if (!known && (!ADVICE.test(text) || NOT_ADVICE.test(text))) return null
  return {
    amountSen: amountIn(text), creditedOn: dateIn(text, today), payer: payerIn(text),
    reference: labelled(text, REFERENCE_LABELS)?.replace(/\s+/g, ' ').slice(0, 120) || null, accountLast4: accountIn(text),
  }
}
