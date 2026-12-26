import { describe, expect, it } from 'vitest'
import { decisionLabel, emailLines, groupEmails, type EmailItem } from '../app/utils/emails'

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

  it('leads with what tells emails apart', () => {
    expect(emailLines(email({ senderName: 'Payroll' }))).toEqual({ lead: '31 Mar 2026', detail: 'Payroll · PAYSLIP' })
    expect(emailLines(email({ what: 'receipt', vendor: 'Kedai Buku', subject: '' }))).toEqual({ lead: 'Kedai Buku', detail: '31 Mar · No subject' })
    expect(emailLines(email({ what: 'insurance' })).lead).toBe('hr@example.com')
  })

  it('says exactly what the button will do', () => {
    expect([decisionLabel(12, 0), decisionLabel(9, 3), decisionLabel(0, 4)]).toEqual(['Keep 12', 'Keep 9, set aside 3', 'Set aside 4'])
  })
})
