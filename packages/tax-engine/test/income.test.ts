import { describe, expect, it } from 'vitest'
import { employmentIncome, type Job } from '../src/index'
import { RM } from './helpers'

const job = (over: Partial<Job>): Job => ({ id: 'j', startDate: '2020-01-01', endDate: null, rates: [], bonuses: [], eaGrossSen: {}, ...over })

describe('employmentIncome', () => {
  it('adds up a job change in June without gaps or overlap', () => {
    const old = job({ endDate: '2026-06-15', rates: [{ from: '2020-01-01', monthlySen: RM(6000) }] })
    const next = job({ startDate: '2026-06-16', rates: [{ from: '2026-06-16', monthlySen: RM(8000) }] })
    expect(employmentIncome(old, 2026).sen).toBe(RM(33000))
    expect(employmentIncome(next, 2026).sen).toBe(RM(52000))
  })
  it('splits a month at a pay change', () => {
    const r = employmentIncome(job({ rates: [{ from: '2025-01-01', monthlySen: RM(3000) }, { from: '2026-04-16', monthlySen: RM(4000) }] }), 2026)
    expect(r.sen).toBe(RM(3 * 3000 + 3500 + 8 * 4000))
  })
  it('counts a bonus in the year it is received, even after leaving', () => {
    const j = job({ endDate: '2026-12-31', rates: [{ from: '2020-01-01', monthlySen: RM(5000) }], bonuses: [{ date: '2027-01-01', amountSen: RM(9000) }] })
    expect(employmentIncome(j, 2026).sen).toBe(RM(60000))
    expect(employmentIncome(j, 2027).sen).toBe(RM(9000))
  })
  it('replaces the estimate with the EA total and never adds it', () => {
    const j = job({ rates: [{ from: '2020-01-01', monthlySen: RM(5000) }], bonuses: [{ date: '2026-03-01', amountSen: RM(5000) }], eaGrossSen: { 2026: RM(64321.09) } })
    expect(employmentIncome(j, 2026)).toEqual({ sen: RM(64321.09), basis: 'ea', active: true })
    expect(employmentIncome(j, 2027).basis).toBe('estimate')
  })
  it('says when pay is unknown instead of reporting zero', () => {
    expect(employmentIncome(job({}), 2026)).toEqual({ sen: 0, basis: 'unknown', active: true })
    expect(employmentIncome(job({ startDate: '2027-02-01' }), 2026)).toEqual({ sen: 0, basis: 'estimate', active: false })
  })
  it('handles a leap February', () => {
    const j = job({ startDate: '2024-02-15', endDate: '2024-02-29', rates: [{ from: '2024-02-15', monthlySen: RM(2900) }] })
    expect(employmentIncome(j, 2024).sen).toBe(RM(1500))
  })
})
