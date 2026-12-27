import { describe, expect, it } from 'vitest'
import { creditIn, maskAccounts } from '../server/lib/credit-text'

const TODAY = '2026-12-27'
const ADVICE = [
  'CREDIT ADVICE', 'Transaction Details', 'Transaction Type : DFT IBG Credit', 'Originator Name : CONTOSO SDN BHD', 'Originator Account No : 8800112233',
  'Reference No : INV-2026-011', 'Other Payment Details : Part time Nov', 'Amount : MYR 464.00', 'Value Date : 26/11/2026',
  'Beneficiary Name : AINA BINTI EXAMPLE', 'Beneficiary Account No : 1234567890123',
].join('\n')
const BODY = 'A transaction amounting to MYR 464.00 for DFT Credit Advice, performed via Example Bank Corporate Banking has been successfully credited to your Account No. 1234567890123 on 26/11/2026 17:13:53.'

describe('reading a credit advice', () => {
  it('reads the amount, the day, the payer, the reference and the last four digits of the account from the PDF text', () => {
    expect(creditIn(ADVICE, TODAY)).toEqual({ amountSen: 46400, creditedOn: '2026-11-26', payer: 'CONTOSO SDN BHD', reference: 'INV-2026-011', accountLast4: '0123' })
  })
  it('reads what the email itself says when there is no file: no payer is named there, so none is made up', () => {
    expect(creditIn(BODY, TODAY)).toEqual({ amountSen: 46400, creditedOn: '2026-11-26', payer: null, reference: null, accountLast4: '0123' })
  })
  it('reads labels with the value on the next line, as a PDF often gives them', () => {
    const text = 'Credit Advice\nPayer Name\nFabrikam Enterprise\nTransaction Amount\nRM 1,250.50\nTransaction Date\n03 Dec 2026\nPayment Reference\nDesign work\nTo Account\n5566-7788-99'
    expect(creditIn(text, TODAY)).toEqual({ amountSen: 125050, creditedOn: '2026-12-03', payer: 'Fabrikam Enterprise', reference: 'Design work', accountLast4: '8899' })
  })
  it('reads a notice in Malay', () => {
    const text = 'Wang masuk: RM500.00 daripada FABRIKAM ENTERPRISE ke akaun anda 5566778899 pada 03/12/2026. Rujukan: Bayaran Nov'
    expect(creditIn(text, TODAY)).toEqual({ amountSen: 50000, creditedOn: '2026-12-03', payer: 'FABRIKAM ENTERPRISE', reference: 'Bayaran Nov', accountLast4: '8899' })
  })
  it('reads an instant transfer notice from an e-wallet', () => {
    const text = 'You have received RM 80.00 from TAN EXAMPLE via DuitNow on 5 Dec 2026.\nRecipient reference: makan'
    expect(creditIn(text, TODAY)).toMatchObject({ amountSen: 8000, creditedOn: '2026-12-05', payer: 'TAN EXAMPLE', reference: 'makan' })
  })
  it('takes nothing else for money received', () => {
    expect(creditIn('TAX INVOICE\nTotal RM 120.00\nPayment received with thanks\n01/12/2026', TODAY)).toBeNull()
    expect(creditIn('DEBIT ADVICE\nAmount : MYR 464.00\nBeneficiary Name : SOMEONE\nValue Date : 26/11/2026', TODAY)).toBeNull()
    expect(creditIn('PAYSLIP November 2026\nBasic 3,000.00\nNet pay 2,640.00 credited to your account 1234567890', TODAY)).toBeNull()
    expect(creditIn('You have transferred RM 200.00 to TAN EXAMPLE. Your account has been debited.', TODAY)).toBeNull()
  })
  it('reads what it can from an email that was picked out by its subject, even when its words are unusual', () => {
    expect(creditIn('MYR 300.00 on 01/12/2026', TODAY, true)).toEqual({ amountSen: 30000, creditedOn: '2026-12-01', payer: null, reference: null, accountLast4: null })
    expect(creditIn('Nothing useful here', TODAY, true)).toEqual({ amountSen: null, creditedOn: null, payer: null, reference: null, accountLast4: null })
  })
  it('leaves an amount in another currency unread, never as ringgit', () => {
    expect(creditIn('CREDIT ADVICE\nAmount : USD 464.00\nValue Date : 26/11/2026', TODAY)?.amountSen).toBeNull()
  })
  it('never takes a day that has not come yet', () => {
    expect(creditIn('CREDIT ADVICE\nAmount : MYR 10.00\nValue Date : 26/11/2027', TODAY)?.creditedOn).toBeNull()
  })
})

describe('account numbers', () => {
  it('keeps only the last four digits of every account number in a text', () => {
    const masked = maskAccounts(`${ADVICE}\n${BODY}`)
    expect(masked).not.toContain('1234567890123')
    expect(masked).not.toContain('8800112233')
    expect(masked).toContain('Beneficiary Account No : •••• 0123')
    expect(masked).toContain('your Account No. •••• 0123 on 26/11/2026')
    expect(masked).toContain('Originator Account No : •••• 2233')
  })
  it('masks numbers written with spaces or dashes, and leaves amounts, dates and references alone', () => {
    expect(maskAccounts('To Account\n5566-7788-99\nAmount RM 1,250.50 Ref INV-2026-011')).toBe('To Account\n•••• 8899\nAmount RM 1,250.50 Ref INV-2026-011')
    expect(maskAccounts('ke akaun anda 5566 7788 99 pada 03/12/2026')).toBe('ke akaun anda •••• 8899 pada 03/12/2026')
    expect(maskAccounts('A/C No: 12345678')).toBe('A/C No: •••• 5678')
  })
  it('is the same after masking twice', () => {
    expect(maskAccounts(maskAccounts(ADVICE))).toBe(maskAccounts(ADVICE))
    expect(creditIn(maskAccounts(ADVICE), TODAY)?.accountLast4).toBe('0123')
  })
})
