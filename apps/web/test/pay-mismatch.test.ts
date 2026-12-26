import { describe, expect, it } from 'vitest'
import { mismatchLine } from '../app/utils/payslip'
import { payMismatch } from '../shared/pay-mismatch'

const RM = (n: number): number => Math.round(n * 100)
type Source = Parameters<typeof payMismatch>[2]
const job = (monthly: number, over: Partial<Source> = {}): Source =>
  ({ startDate: '2024-01-01', endDate: null, basis: 'estimate', pay: [{ id: 'first', from: '2024-01-01', monthlySen: RM(monthly) }], ...over })
/** Twelve months of payslips, from the gross on each. Null: read, but with no gross. Undefined: no payslip. */
const slips = (gross: (number | null | undefined)[]) => Array.from({ length: 12 }, (_, i) => {
  const g = gross[i]
  return g === undefined ? { state: 'missing' as const, grossSen: null } : { state: 'found' as const, grossSen: g === null ? null : RM(g) }
})
const from = (month: number, gross: number | null, to = 12): (number | null | undefined)[] => Array.from({ length: 12 }, (_, i) => i + 1 >= month && i + 1 <= to ? gross : undefined)

describe('recorded pay that disagrees with the payslips', () => {
  it('is found when the latest months all show the same pay and it is not the recorded one', () => {
    const found = payMismatch(2026, slips(from(7, 7000)), job(9500))
    expect(found).toEqual({ month: 7, from: '2026-07-01', slipSen: RM(7000), recordedSen: RM(9500), entryId: null })
    expect(mismatchLine(found!)).toBe('Your payslips from July show RM 7,000 a month, not RM 9,500.')
  })

  it('needs two months in a row', () => {
    expect(payMismatch(2026, slips(from(12, 7000)), job(9500))).toBeNull()
    expect(payMismatch(2026, slips(from(11, 7000)), job(9500))).toMatchObject({ month: 11 })
    // October and December, with November missing, are not in a row.
    expect(payMismatch(2026, slips([...from(10, 7000, 10).slice(0, 10), undefined, 7000]), job(9500))).toBeNull()
  })

  it('is not set off by one odd month', () => {
    const bonus = [...from(1, 7000, 11).slice(0, 11), 14_000]
    expect(payMismatch(2026, slips(bonus), job(7000))).toBeNull()
    // Unpaid leave in June, then back to the recorded pay.
    expect(payMismatch(2026, slips([7000, 7000, 7000, 7000, 7000, 4200, 7000, 7000]), job(7000))).toBeNull()
  })

  it('says nothing when the payslips match', () => {
    expect(payMismatch(2026, slips(from(1, 7000)), job(7000))).toBeNull()
    expect(payMismatch(2026, slips([]), job(7000))).toBeNull()
  })

  it('finds a pay rise from the month it started', () => {
    const rise = [7000, 7000, 7000, 7000, 7000, 7000, 8000, 8000, 8000, 8000]
    expect(payMismatch(2026, slips(rise), job(7000))).toEqual({ month: 7, from: '2026-07-01', slipSen: RM(8000), recordedSen: RM(7000), entryId: null })
    // Once the rise is recorded there is nothing to say.
    const recorded = job(7000, { pay: [{ id: 'first', from: '2024-01-01', monthlySen: RM(7000) }, { id: 'rise', from: '2026-07-01', monthlySen: RM(8000) }] })
    expect(payMismatch(2026, slips(rise), recorded)).toBeNull()
  })

  it('goes back only as far as the recorded pay is wrong', () => {
    // The rise was recorded for September, and the payslips show it from July: the latest months agree, so nothing is asked.
    const late = job(7000, { pay: [{ id: 'first', from: '2024-01-01', monthlySen: RM(7000) }, { id: 'rise', from: '2026-09-01', monthlySen: RM(8000) }] })
    expect(payMismatch(2026, slips([7000, 7000, 7000, 7000, 7000, 7000, 8000, 8000, 8000, 8000]), late)).toBeNull()
    // A rise recorded that the payslips never show: it is that line which is wrong.
    const never = job(7000, { pay: [{ id: 'first', from: '2024-01-01', monthlySen: RM(7000) }, { id: 'rise', from: '2026-09-01', monthlySen: RM(9000) }] })
    expect(payMismatch(2026, slips(from(1, 7000)), never)).toEqual({ month: 9, from: '2026-09-01', slipSen: RM(7000), recordedSen: RM(9000), entryId: 'rise' })
  })

  it('changes the first pay when the job began in the month the payslips start', () => {
    const started = job(9500, { startDate: '2026-07-01', pay: [{ id: 'first', from: '2026-07-01', monthlySen: RM(9500) }] })
    expect(payMismatch(2026, slips(from(7, 7000)), started)).toMatchObject({ month: 7, from: '2026-07-01', entryId: 'first' })
    // The first pay also covers the days before its own date.
    const corrected = job(9500, { startDate: '2026-07-01', pay: [{ id: 'first', from: '2026-08-15', monthlySen: RM(9500) }] })
    expect(payMismatch(2026, slips(from(7, 7000)), corrected)).toMatchObject({ month: 7, entryId: 'first' })
  })

  it('ignores payslips without a gross figure', () => {
    expect(payMismatch(2026, slips(from(7, null)), job(9500))).toBeNull()
    // December was read without one, so the latest months that say anything are October and November.
    expect(payMismatch(2026, slips([...from(10, 7000, 11).slice(0, 11), null]), job(9500))).toMatchObject({ month: 10, slipSen: RM(7000) })
  })

  it('says nothing without recorded pay, or once the EA form total is used', () => {
    expect(payMismatch(2026, slips(from(7, 7000)), job(9500, { pay: [] }))).toBeNull()
    expect(payMismatch(2026, slips(from(7, 7000)), job(9500, { basis: 'ea' }))).toBeNull()
  })

  it('judges each job by its own payslips', () => {
    const [main, weekends] = [job(9500), job(1000)]
    expect(payMismatch(2026, slips(from(7, 7000)), main)).toMatchObject({ slipSen: RM(7000), recordedSen: RM(9500) })
    expect(payMismatch(2026, slips(from(7, 1000)), weekends)).toBeNull()
    expect(payMismatch(2026, slips(from(3, 1200)), weekends)).toMatchObject({ month: 3, slipSen: RM(1200), recordedSen: RM(1000) })
  })
})
