import { describe, expect, it } from 'vitest'
import { decisionLabel, emailLines, emailYears, groupEmails, type EmailItem } from '../app/utils/emails'

let n = 0
const email = (over: Partial<EmailItem>): EmailItem => ({
  id: String(n++), sentOn: '2026-03-31', sender: 'hr@example.com', senderName: null, subject: 'PAYSLIP', what: 'pay', vendor: null, totalSen: null, relief: null, files: 1, locked: false, ...over,
})

describe('emails on the page', () => {
  it('makes one group per kind, and one per relief for receipts, with what matters first', () => {
    const groups = groupEmails([
      email({ what: 'receipt', relief: 'Lifestyle', totalSen: 100_00 }), email({ what: 'receipt', relief: 'Sports and gym', totalSen: 300_00 }),
      email({ what: 'donation' }), email({ what: 'tax', totalSen: 50_00 }), email({ totalSen: 5000_00 }), email({ what: 'receipt', relief: 'Lifestyle', totalSen: 20_50 }), email({}),
    ])
    expect(groups.map(g => [g.title, g.finds.length, g.totalSen])).toEqual([
      ['Payslips', 2, null], ['Tax and contributions', 1, null], ['Donations', 1, null], ['Sports and gym', 1, 300_00], ['Lifestyle', 2, 120_50],
    ])
    expect(groupEmails([])).toEqual([])
  })

  it('keeps each year apart, newest first, so that nothing from another year is kept unnoticed', () => {
    const groups = groupEmails([
      email({ sentOn: '2025-03-31' }), email({}), email({ what: 'receipt', relief: 'Lifestyle', totalSen: 100_00, sentOn: '2025-06-01' }),
      email({ what: 'receipt', relief: 'Lifestyle', totalSen: 20_00 }), email({ what: 'receipt', relief: 'Lifestyle', totalSen: 5_00, sentOn: '2025-07-01' }),
    ])
    expect(groups.map(g => [g.year, g.title, g.finds.length, g.totalSen])).toEqual([
      [2026, 'Payslips', 1, null], [2026, 'Lifestyle', 1, 20_00], [2025, 'Payslips', 1, null], [2025, 'Lifestyle', 2, 105_00],
    ])
    expect(new Set(groups.map(g => g.key)).size).toBe(4)
    expect(emailYears(groups, 2026).map(y => [y.year, y.heading, y.groups.length])).toEqual([[2026, '2026', 2], [2025, '2025', 2]])
    // With nothing but this year's, a heading would only be in the way.
    expect(emailYears(groups.filter(g => g.year === 2026), 2026).map(y => y.heading)).toEqual([null])
    expect(emailYears(groups.filter(g => g.year === 2025), 2026).map(y => y.heading)).toEqual(['2025'])
  })

  it('shows the year of a receipt that is not from this year', () => {
    expect(emailLines(email({ what: 'receipt', vendor: 'Kedai Buku', sentOn: '2025-03-31' }), 2026).detail).toBe('31 Mar 2025 · PAYSLIP')
    expect(emailLines(email({ what: 'receipt', vendor: 'Kedai Buku' }), 2026).detail).toBe('31 Mar · PAYSLIP')
  })

  it('leads with what tells emails apart', () => {
    expect(emailLines(email({ senderName: 'Payroll' }))).toEqual({ lead: '31 Mar 2026', detail: 'Payroll · PAYSLIP' })
    expect(emailLines(email({ what: 'receipt', vendor: 'Kedai Buku', subject: '' }))).toEqual({ lead: 'Kedai Buku', detail: '31 Mar · No subject' })
    expect(emailLines(email({ what: 'insurance' })).lead).toBe('hr@example.com')
  })

  it('says exactly what the button will do', () => {
    expect([decisionLabel(12, 0), decisionLabel(9, 3), decisionLabel(0, 4)]).toEqual(['Keep 12', 'Keep 9, set aside 3', 'Set aside 4'])
  })
})
