import { describe, expect, it } from 'vitest'
import { monthsPaid, monthsPaidText } from '../app/utils/income'
import { payIn } from '../shared/pay'

const line = (id: string, from: string, monthlySen: number) => ({ id, from, monthlySen })
const job = (pay: ReturnType<typeof line>[], startDate = '2025-01-01', endDate: string | null = null) => ({ pay, startDate, endDate })

describe('pay lines that each cover one whole month', () => {
  it('reads a run of payslip months as one row with what they add up to', () => {
    const pay = [line('a', '2025-01-01', 350000), line('m1', '2026-01-01', 418000), line('m2', '2026-02-01', 563000), line('m3', '2026-03-01', 389000), line('z', '2026-04-01', 350000)]
    const found = monthsPaid(2026, payIn(2026, job(pay)))
    expect(found).toEqual({ ids: ['m1', 'm2', 'm3'], first: 1, last: 3, totalSen: 1370000 })
    expect(monthsPaidText(found!)).toBe('January to March')
  })

  it('counts the months when some between them are missing', () => {
    const pay = [line('a', '2025-01-01', 480000), line('m2', '2026-02-01', 500000), line('m3', '2026-03-01', 510000), line('b', '2026-04-01', 480000), line('m7', '2026-07-01', 530000), line('c', '2026-08-01', 480000)]
    const found = monthsPaid(2026, payIn(2026, job(pay)))
    expect(found?.ids).toEqual(['m2', 'm3', 'm7'])
    expect(monthsPaidText(found!)).toBe('3 months, February to July')
  })

  it('leaves one or two single months as ordinary lines', () => {
    const pay = [line('a', '2025-01-01', 350000), line('m1', '2026-01-01', 418000), line('m2', '2026-02-01', 563000), line('z', '2026-03-01', 350000)]
    expect(monthsPaid(2026, payIn(2026, job(pay)))).toBeNull()
  })

  it('does not take a part month, a longer period, or a month of another year', () => {
    const pay = [line('p', '2026-01-17', 300000), line('m2', '2026-02-01', 310000), line('m3', '2026-03-01', 320000), line('long', '2026-04-01', 330000), line('m12', '2026-12-01', 340000), line('next', '2027-01-01', 350000), line('after', '2027-02-01', 300000)]
    // 17 to 31 Jan is a part month; April to November is one long line; January 2027 is a whole month of another year.
    expect(monthsPaid(2026, payIn(2026, job(pay, '2026-01-17')))?.ids).toEqual(['m2', 'm3', 'm12'])
    // A job that ends on the last day of a month makes that month whole.
    expect(monthsPaid(2026, payIn(2026, job(pay.slice(0, 4), '2026-01-17', '2026-04-30')))?.ids).toEqual(['m2', 'm3', 'long'])
    // The last line has no end, so it is never one month.
    expect(monthsPaid(2026, payIn(2026, job(pay.slice(0, 3), '2026-01-17')))).toBeNull()
  })

  it('knows February in a leap year', () => {
    const pay = [line('m1', '2028-01-01', 100000), line('m2', '2028-02-01', 200000), line('m3', '2028-03-01', 300000), line('z', '2028-04-01', 100000)]
    expect(monthsPaid(2028, payIn(2028, job(pay, '2028-01-01')))?.ids).toEqual(['m1', 'm2', 'm3'])
  })
})
