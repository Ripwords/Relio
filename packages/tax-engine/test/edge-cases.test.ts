import { afterEach, describe, expect, it } from 'vitest'
import { assess, employmentIncome, type Job } from '../src/index'
import { RM, child, claim, person, relief, rules } from './helpers'

const zones = ['UTC', 'Asia/Kuala_Lumpur', 'America/Los_Angeles']
const originalZone = process.env.TZ
afterEach(() => {
  if (originalZone === undefined) delete process.env.TZ
  else process.env.TZ = originalZone
})

describe('a child around their 18th birthday', () => {
  const reliefs = (year: number, over: Parameters<typeof child>[2]) => {
    const result = assess(rules(year), person(year, 120000, { dependents: [child('kid', '2008-12-31', over)] }))
    return {
      under18: relief(result, 'CHILD_UNDER_18').allowedSen,
      preTertiary: relief(result, 'CHILD_PRE_TERTIARY').allowedSen,
      tertiary: relief(result, 'CHILD_TERTIARY').allowedSen,
    }
  }

  it('gives one relief, never two, in the year they turn 18 on the last day', () => {
    expect(reliefs(2026, { education: 'none' })).toEqual({ under18: RM(2000), preTertiary: 0, tertiary: 0 })
    expect(reliefs(2026, { education: 'tertiaryLocal' })).toEqual({ under18: 0, preTertiary: 0, tertiary: RM(8000) })
    const school = reliefs(2026, { education: 'preTertiary' })
    expect(school.under18 + school.preTertiary + school.tertiary).toBe(RM(2000))
  })

  it('depends only on their studies from the next year', () => {
    expect(reliefs(2027, { education: 'none' })).toEqual({ under18: 0, preTertiary: 0, tertiary: 0 })
    expect(reliefs(2027, { education: 'preTertiary' })).toEqual({ under18: 0, preTertiary: RM(2000), tertiary: 0 })
    expect(reliefs(2027, { education: 'tertiaryLocal' })).toEqual({ under18: 0, preTertiary: 0, tertiary: RM(8000) })
  })
})

describe('the RM35,000 rebate boundary', () => {
  const taxWith = (lifestyle: number) => {
    const result = assess(rules(2026), person(2026, 46500, { claims: [claim('LIFESTYLE', lifestyle)] }))
    return { chargeable: result.chargeableSen, tax: result.taxSen }
  }

  it('is given at the limit and one sen under, and not one sen over', () => {
    expect(assess(rules(2026), person(2026, 43999.99))).toMatchObject({ chargeableSen: RM(34999.99), taxSen: RM(200) })
    expect(assess(rules(2026), person(2026, 44000))).toMatchObject({ chargeableSen: RM(35000), taxSen: RM(200) })
    expect(assess(rules(2026), person(2026, 44000.01))).toMatchObject({ chargeableSen: RM(35000.01), taxSen: RM(600) })
  })

  it('can be reached by the last sen of a relief', () => {
    expect(taxWith(2500)).toEqual({ chargeable: RM(35000), tax: RM(200) })
    expect(taxWith(2499.99)).toEqual({ chargeable: RM(35000.01), tax: RM(600) })
  })
})

describe('income dates in any server time zone', () => {
  const job: Job = {
    id: 'j', startDate: '2025-01-01', endDate: '2026-12-31', eaGrossSen: {},
    rates: [{ from: '2025-01-01', monthlySen: RM(5000) }],
    bonuses: [{ date: '2025-12-31', amountSen: RM(100) }, { date: '2026-01-01', amountSen: RM(2000) }, { date: '2027-01-01', amountSen: RM(9000) }],
  }

  it.each(zones)('puts a bonus paid on 1 January in the new year in %s', (zone) => {
    process.env.TZ = zone
    expect(Intl.DateTimeFormat().resolvedOptions().timeZone).toBe(zone)
    expect(employmentIncome(job, 2025).sen).toBe(RM(60100))
    expect(employmentIncome(job, 2026).sen).toBe(RM(62000))
    expect(employmentIncome(job, 2027).sen).toBe(RM(9000))
  })
})
