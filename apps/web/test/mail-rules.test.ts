import { describe, expect, it } from 'vitest'
import { likelyTax } from '../server/lib/mail-rules'

const guess = (subject: string, attachments: string[] = [], from = 'Bank Alerts <no-reply@bank.example>') => likelyTax({ from, subject, attachments }, { credit: true })

describe('money received from a bank or e-wallet', () => {
  it.each([
    'DFT IBG CREDIT ADVICE',
    'IBG Credit Advice',
    'Credit Advice - Interbank GIRO',
    'DuitNow Credit Notification',
    'DUITNOW TRANSFER CREDIT ADVICE',
    'Instant Transfer Credit Advice',
    'RENTAS Credit Advice',
    'TT Credit Advice: Inward Telegraphic Transfer',
    'Inward Remittance Advice',
    'Funds Received',
    'You have received a DuitNow transfer',
    'Payment received into your account',
    'Transfer received from CONTOSO SDN BHD',
    'Incoming transfer to your savings account',
    'Incoming funds notification',
    'Your account has been credited',
    'RM 464.00 has been successfully credited to your account',
    'Remittance Advice',
    'Payment Advice from Contoso Sdn Bhd',
    'PAYMENT ADVICE',
    'Wang masuk ke akaun anda',
    'WANG MASUK: RM500.00',
    'Akaun anda telah dikreditkan',
    'Makluman: RM 1,200.00 telah dikreditkan ke akaun anda',
    'Nasihat Kredit IBG',
    'You\'ve received RM 80.00',
    'You have received money in your eWallet',
    'Money received: RM 35.00 from a friend',
    'GIRO credit to your account',
    'Interbank GIRO Credit Advice',
  ])('picks out "%s"', (subject) => {
    expect(guess(subject)).toBe('credit')
  })

  it('goes by the file name when the subject says nothing', () => {
    expect(guess('Transaction notification', ['Credit_Advice_20261126.pdf'])).toBe('credit')
    expect(guess('Advice', ['IBG_CREDIT_ADVICE.PDF'])).toBe('credit')
    expect(guess('E-services notification', ['RemittanceAdvice-00123.pdf'])).toBe('credit')
  })

  it.each([
    'Debit Advice',
    'IBG DEBIT ADVICE',
    'DuitNow Transfer Successful',
    'You have transferred RM 200.00 to Tan',
    'Payment successful to Tenaga Example',
    'Your transfer to a savings account was successful',
    'Fund transfer to third party account',
    'Pindahan wang berjaya',
    'Akaun anda telah didebitkan',
    'Outgoing transfer notification',
    'Your OTP is 123456',
    'TAC for your transaction',
    'Credit card transaction alert',
    'Your credit card payment has been received',
    'Card spend alert: RM 54.20',
    'Your e-Statement is ready',
    'Credit card e-statement for November',
    'Cashback credited to your wallet',
    'You have earned reward points',
    'Reload successful',
    'eWallet top up successful',
    'Your credit limit has been increased',
    'Weekly newsletter',
    'Security alert: new sign-in',
    'Personal loan approved and credited to your account',
  ])('does not take "%s" for money received', (subject) => {
    expect(guess(subject)).not.toBe('credit')
  })

  it('lets pay and tax win, so a payslip is still a payslip', () => {
    expect(guess('Salary credit advice for November')).toBe('pay')
    expect(guess('Payment advice', ['Payslip_Nov.pdf'])).toBe('pay')
    expect(guess('KWSP: dividend has been credited to your account')).toBe('tax')
    expect(guess('LHDN refund has been credited')).toBe('tax')
  })

  it('still sorts what it sorted before', () => {
    expect(guess('Your order is confirmed')).toBe('receipt')
    expect(guess('Tax Invoice INV-0042')).toBe('receipt')
    expect(guess('Payment successful')).toBe('receipt')
    expect(guess('Annual premium statement')).toBe('insurance')
    expect(guess('Resit derma anda')).toBe('donation')
    expect(guess('Hello there')).toBeNull()
  })

  it('is not looked for unless asked, so the mailbox checks never collect it by themselves', () => {
    const unasked = (subject: string, attachments: string[] = []) => likelyTax({ from: 'Bank Alerts <no-reply@bank.example>', subject, attachments })
    expect(unasked('DFT IBG CREDIT ADVICE')).toBeNull()
    expect(unasked('You have received a DuitNow transfer')).toBeNull()
    expect(unasked('Transaction notification', ['Credit_Advice_20261126.pdf'])).toBeNull()
    expect(unasked('WANG MASUK: RM500.00')).toBeNull()
    // What the other signs made of an email before money received was known is what they make of it again.
    expect(unasked('Payment received into your account')).toBe('receipt')
    expect(unasked('Salary credit advice for November')).toBe('pay')
  })
})
