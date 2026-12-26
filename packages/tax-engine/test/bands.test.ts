import { describe, expect, it } from 'vitest'
import { assess, taxByBand, taxOnBands } from '../src/index'
import { RM, person, rules } from './helpers'

const bands = [{ fromSen: 0, rateBp: 0 }, { fromSen: RM(5000), rateBp: 100 }, { fromSen: RM(20000), rateBp: 300 }, { fromSen: RM(35000), rateBp: 600 }]

describe('tax by band', () => {
  it('says how much of the chargeable income falls in each band, and the tax on it', () => {
    expect(taxByBand(bands, RM(24170))).toEqual([
      { fromSen: 0, toSen: RM(5000), rateBp: 0, amountSen: RM(5000), taxSen: 0 },
      { fromSen: RM(5000), toSen: RM(20000), rateBp: 100, amountSen: RM(15000), taxSen: RM(150) },
      { fromSen: RM(20000), toSen: RM(35000), rateBp: 300, amountSen: RM(4170), taxSen: RM(125.1) },
    ])
  })

  it('leaves out the bands the income does not reach, and has no top for the last one', () => {
    expect(taxByBand(bands, 0)).toEqual([])
    expect(taxByBand(bands, RM(5000))).toHaveLength(1)
    expect(taxByBand(bands, RM(50000)).at(-1)).toEqual({ fromSen: RM(35000), toSen: null, rateBp: 600, amountSen: RM(15000), taxSen: RM(900) })
  })

  it('always adds up to the tax on the whole amount, to the sen', () => {
    for (const year of [2023, 2024, 2025, 2026, 2027]) {
      for (const chargeableSen of [1, 33, RM(4999.99), RM(5000.01), RM(20000.37), RM(77330), RM(123456.78), RM(2_500_000.05)]) {
        const rows = taxByBand(rules(year).bands, chargeableSen)
        expect(rows.reduce((n, b) => n + b.taxSen, 0)).toBe(taxOnBands(rules(year).bands, chargeableSen))
        expect(rows.reduce((n, b) => n + b.amountSen, 0)).toBe(chargeableSen)
      }
    }
  })

  it('agrees with an assessment', () => {
    const r = assess(rules(2026), person(2026, 114000))
    expect(taxByBand(rules(2026).bands, r.chargeableSen).reduce((n, b) => n + b.taxSen, 0)).toBe(r.bandTaxSen)
  })
})
