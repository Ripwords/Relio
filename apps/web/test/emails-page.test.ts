import { describe, expect, it } from 'vitest'
import { decisionLabel, emailDecision, emailLines, emailYears, groupEmails, openYear, tickAll, ticksOf, type EmailItem } from '../app/utils/emails'

let n = 0
const email = (over: Partial<EmailItem>): EmailItem => ({
  id: String(n++), sentOn: '2026-03-31', sender: 'hr@example.com', senderName: null, subject: 'PAYSLIP', what: 'pay', vendor: null, totalSen: null, relief: null, files: 1, locked: false, payer: null, payerKey: null, creditedOn: null, said: null, repeat: false, ...over,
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

  it('groups money received by payer, counts a repeated notice once, and says what to do only once', () => {
    const credit = (over: Partial<EmailItem>): EmailItem => email({ what: 'credit', subject: 'DFT IBG CREDIT ADVICE', payer: 'CONTOSO DIGITAL SDN BHD', payerKey: 'contoso digital', ...over })
    const groups = groupEmails([
      credit({ totalSen: 464_00, creditedOn: '2026-03-26' }), credit({ totalSen: 480_00, creditedOn: '2026-02-26', payer: 'Contoso Digital Sdn. Bhd.' }),
      credit({ totalSen: 480_00, creditedOn: '2026-02-26', repeat: true }),
      credit({ totalSen: 350_00, payer: 'FABRIKAM EVENTS', payerKey: 'fabrikam events', said: 'side' }), credit({ totalSen: 120_00, payer: null, payerKey: null }),
      credit({ totalSen: 90_00, payer: 'TAILSPIN STORE', payerKey: 'tailspin store' }), email({}),
    ])
    expect(groups.map(g => [g.title, g.counted, g.totalSen])).toEqual([
      ['Payslips', undefined, null], ['CONTOSO DIGITAL SDN BHD', '· 3 transfers', 944_00], ['FABRIKAM EVENTS', '· 1 transfer', 350_00],
      ['Money received · payer not read', '· 1 transfer', 120_00], ['TAILSPIN STORE', '· 1 transfer', 90_00],
    ])
    expect(groups.map(g => g.hint).slice(1)).toEqual([
      'Money received. Keep these, then say once for each payer what the money is. None of it is income until you do.',
      'Money received. Suggested · same payer as before: income from side work. Nothing counts until you confirm it.', 'Money received', 'Money received',
    ])
    expect(emailLines(groups[1]!.finds[2]!)).toEqual({ lead: '26 Feb 2026', detail: 'Same as another notice, counted once · DFT IBG CREDIT ADVICE' })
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

  describe('with several years waiting', () => {
    const many = (n: number, over: Partial<EmailItem>): EmailItem[] => Array.from({ length: n }, () => email(over))
    const finds = [
      ...many(40, {}), ...many(5, { what: 'receipt', relief: 'Lifestyle', totalSen: 10_00 }),
      ...many(12, { sentOn: '2025-05-31' }), ...many(3, { what: 'insurance', sentOn: '2025-02-01' }),
      ...many(2, { what: 'receipt', relief: 'Lifestyle', totalSen: 10_00, sentOn: '2024-02-01' }),
    ]
    const years = emailYears(groupEmails(finds), 2026)
    const [now, last, before] = years
    const none = new Set<string>()

    it('says in one line what each year holds', () => {
      expect(years.map(y => [y.year, y.finds.length, y.summary])).toEqual([
        [2026, 45, 'Payslips 40, Lifestyle 5'], [2025, 15, 'Payslips 12, Insurance 3'], [2024, 2, 'Lifestyle 2'],
      ])
    })

    it('starts with every year ticked, and the button says how many years it covers', () => {
      const all = emailDecision(years, none)
      expect([all.keep.length, all.aside.length, all.label]).toEqual([62, 0, 'Keep 62 from 3 years'])
      expect(years.map(y => ticksOf(y.finds, none))).toEqual([
        { box: true, count: '45 emails' }, { box: true, count: '15 emails' }, { box: true, count: '2 emails' },
      ])
    })

    it('unticks a whole year at its heading, and names the only year left', () => {
      const without = tickAll(tickAll(none, last!.finds, false), before!.finds, false)
      expect(ticksOf(last!.finds, without)).toEqual({ box: false, count: '0 of 15 ticked' })
      const one = emailDecision(years, without)
      expect([one.keep.length, one.aside.length, one.label]).toEqual([45, 17, 'Keep 45 from 2026, set aside 17'])
      expect(emailDecision(years, tickAll(without, now!.finds, false)).label).toBe('Set aside 62')
      // Ticking the year again brings all of it back, and leaves the other year alone.
      const back = tickAll(without, last!.finds, true)
      expect(ticksOf(last!.finds, back).box).toBe(true)
      expect(emailDecision(years, back).label).toBe('Keep 60 from 2 years, set aside 2')
    })

    it('shows a year as mixed when only some of it is ticked', () => {
      const some = tickAll(none, last!.groups[1]!.finds, false)
      expect(ticksOf(last!.finds, some)).toEqual({ box: 'indeterminate', count: '12 of 15 ticked' })
      expect(ticksOf(last!.groups[0]!.finds, some).box).toBe(true)
      expect(ticksOf(last!.groups[1]!.finds, some).box).toBe(false)
      expect(emailDecision(years, some).label).toBe('Keep 59 from 3 years, set aside 3')
      expect(ticksOf([email({})], none).count).toBe('1 email')
    })

    it('opens the newest year and folds the others until someone opens them', () => {
      const untouched = new Map<number, boolean>()
      expect(years.map(y => openYear(years, y.year, untouched))).toEqual([true, false, false])
      expect(years.map(y => openYear(years, y.year, new Map([[2026, false], [2024, true]])))).toEqual([false, false, true])
      // Once this year is dealt with, the next one opens by itself.
      expect(years.slice(1).map(y => openYear(years.slice(1), y.year, untouched))).toEqual([true, false])
    })

    it('keeps a single year as plain as before', () => {
      for (const only of [[now!], [last!]]) {
        expect(emailDecision(only, none).label).toBe(`Keep ${only[0]!.finds.length}`)
        expect(openYear(only, only[0]!.year, new Map())).toBe(true)
      }
      expect(emailDecision([now!], tickAll(none, now!.groups[1]!.finds, false)).label).toBe('Keep 40, set aside 5')
      expect(emailDecision([], none)).toEqual({ keep: [], aside: [], label: 'Keep 0' })
    })
  })
})
