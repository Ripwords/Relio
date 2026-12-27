import { describe, expect, it } from 'vitest'
import { claimCategories, claimSets, matchesClaim, showCounts, type ClaimTotals, type ListedClaim } from '../shared/claim-list'

let next = 0
function claim(patch: Partial<ListedClaim> = {}): ListedClaim {
  return {
    id: String(++next), code: 'SPORT', name: 'Sports and gym', amountSen: 1484, issuer: 'Kelab Sukan', date: '2026-03-01',
    claimant: 'self', childId: null, who: null, note: null, notCounted: null, noDocument: false, duplicate: null, ...patch,
  }
}
const relief = (code: string, capSen: number | null, allowedSen: number, children: ClaimTotals['reliefs'] = [], name = code, leftSen = Math.max(0, (capSen ?? 0) - allowedSen)): ClaimTotals['reliefs'][number] =>
  ({ code, name, capSen, allowedSen, claimedSen: allowedSen, leftSen, automatic: false, status: 'eligible', children })
const totals = (reliefs: ClaimTotals['reliefs'], patch: Partial<ClaimTotals> = {}): ClaimTotals =>
  ({ reliefs, donations: { claimedSen: 0, allowedSen: 0 }, rebates: { zakatSen: 0, levySen: 0 }, ...patch })
const shape = (rows: ListedClaim[], sort: 'amount' | 'date' | 'issuer' = 'amount') =>
  claimSets(rows, sort).map(s => s.repeat ? `${s.issuer} ${s.rows.length}x${s.repeat.amountSen}=${s.totalSen}` : s.bills ? `${s.issuer} ${s.bills.count} bills=${s.totalSen}` : `${s.issuer} ${s.totalSen}`)

describe('the claims of one relief', () => {
  it('folds equal bills, keeps one of another price apart, and puts three or more loose bills of an issuer under it', () => {
    const gym = [...Array.from({ length: 7 }, () => claim()), claim({ amountSen: 2968 })]
    const telco = [2500, 3000, 3850].map(amountSen => claim({ issuer: 'Telco Mobile', amountSen }))
    expect(shape([...gym, ...telco, claim({ issuer: 'Kedai Buku', amountSen: 900 })])).toEqual([
      'Kelab Sukan 7x1484=10388', 'Telco Mobile 3 bills=9350', 'Kelab Sukan 2968', 'Kedai Buku 900',
    ])
  })
  it('never hides a possible duplicate or a refused claim inside an issuer, and folds only bills refused for the same reason', () => {
    const rows = [claim({ amountSen: 100, duplicate: 'd1' }), claim({ amountSen: 200, notCounted: 'Not counted. A' }), claim({ amountSen: 300 }), claim({ amountSen: 400 })]
    expect(claimSets(rows, 'amount').map(s => s.rows.length)).toEqual([1, 1, 1, 1])
    expect(shape([claim({ notCounted: 'Not counted. A' }), claim({ notCounted: 'Not counted. A' }), claim({ notCounted: 'Not counted. B' }), claim({ duplicate: 'd' }), claim({ duplicate: 'd' })]))
      .toEqual(['Kelab Sukan 2x1484=2968', 'Kelab Sukan 1484', 'Kelab Sukan 1484', 'Kelab Sukan 1484'])
  })
  it('lists bills inside a line by date with the undated last, and sorts lines by newest date or by issuer', () => {
    const rows = [claim({ date: null }), claim({ date: '2026-05-01' }), claim({ date: '2026-02-01' }), claim({ issuer: 'Apotek', amountSen: 500, date: '2026-06-09' }), claim({ issuer: null, amountSen: 700, date: null })]
    expect(claimSets(rows, 'amount')[0]?.rows.map(r => r.date)).toEqual(['2026-02-01', '2026-05-01', null])
    expect(shape(rows, 'date')).toEqual(['Apotek 500', 'Kelab Sukan 3x1484=4452', 'null 700'])
    expect(shape(rows, 'issuer')).toEqual(['Apotek 500', 'Kelab Sukan 3x1484=4452', 'null 700'])
  })
})

describe('finding a claim', () => {
  const rows = [
    claim({ issuer: 'KLINIK PERGIGIAN SENYUM SDN. BHD.', name: 'Dental', amountSen: 25000, who: 'Aiman', childId: 'c1', claimant: 'child' }),
    claim({ amountSen: 12500, noDocument: true }), claim({ amountSen: 2500, notCounted: 'Not counted. A' }), claim({ amountSen: 2550, duplicate: 'd1' }),
  ]
  const found = (q: string, patch = {}) => rows.filter(r => matchesClaim(r, { q, who: null, show: 'all', ...patch })).map(r => r.amountSen)
  it('searches the issuer, the relief and who it was for, whatever the case, and needs every word', () => {
    expect(found('senyum')).toEqual([25000])
    expect(found('GYM kelab')).toEqual([12500, 2500, 2550])
    expect(found('aiman dental')).toEqual([25000])
    expect(found('kelab dental')).toEqual([])
  })
  it('finds an amount by its ringgit or its exact figure, and not by a part of a larger one', () => {
    expect(found('25')).toEqual([2500, 2550])
    expect(found('rm 25.5')).toEqual([2550])
    expect(found('1,250')).toEqual([])
    expect(found('125')).toEqual([12500])
  })
  it('filters by who it was for and by what is wrong, and counts each', () => {
    expect(found('', { who: 'c1' })).toEqual([25000])
    expect(found('', { who: 'self' })).toEqual([12500, 2500, 2550])
    expect(found('', { show: 'look' })).toEqual([2500, 2550])
    expect(found('', { show: 'notCounted' })).toEqual([2500])
    expect(found('', { show: 'noDocument' })).toEqual([12500])
    expect(showCounts(rows)).toEqual({ all: 4, look: 2, notCounted: 1, noDocument: 1 })
  })
})

describe('claims by relief', () => {
  const dental = [claim({ code: 'DENTAL', name: 'Dental', amountSen: 135000 })]
  const medical = (allowedSen: number, children: ClaimTotals['reliefs']) => relief('MEDICAL', 1000000, allowedSen, children, 'Medical expenses')
  it('gives each relief what was claimed, what counts and what is over its limit, the one that counts most first', () => {
    const rows = [claim({ amountSen: 80000 }), claim({ amountSen: 50000 }), claim({ amountSen: 9000, notCounted: 'Not counted. A' }), claim({ code: 'BOOKS', name: 'Books', amountSen: 20000 })]
    const { categories, summary } = claimCategories(rows, rows, totals([relief('BOOKS', 250000, 20000), relief('SPORT', 100000, 100000)]), 'amount')
    expect(categories.map(c => [c.code, c.count, c.claimedSen, c.countedSen, c.capSen, c.overSen, c.refusedSen, c.parts.length])).toEqual([
      ['SPORT', 3, 139000, 100000, 100000, 30000, 9000, 0],
      ['BOOKS', 1, 20000, 20000, 250000, 0, 0, 0],
    ])
    expect(summary).toEqual({ count: 4, of: 4, claimedSen: 159000, countedSen: 120000 })
  })
  it('counts only the claims shown in each heading, drops reliefs with none, and keeps the totals of the whole relief', () => {
    const rows = [claim({ amountSen: 80000 }), claim({ amountSen: 50000, noDocument: true }), claim({ code: 'BOOKS', name: 'Books', amountSen: 20000 })]
    const view = totals([relief('SPORT', 100000, 100000), relief('BOOKS', 100000, 20000)])
    const { categories, summary } = claimCategories(rows, rows.filter(r => r.noDocument), view, 'amount')
    expect(categories.map(c => [c.code, c.count, c.of, c.claimedSen, c.overSen])).toEqual([['SPORT', 1, 2, 130000, 30000]])
    expect(summary).toEqual({ count: 1, of: 3, claimedSen: 50000, countedSen: null })
  })
  it('lists a part with a lower limit of its own under its relief, with its limit, what is over it and its room, and names the unused ones', () => {
    const rows = [...dental, claim({ code: 'CHECKUP', name: 'Check-ups', amountSen: 38800 }), claim({ code: 'MEDICAL', name: 'Medical expenses', amountSen: 50000 })]
    const view = totals([medical(188800, [
      relief('DENTAL', 100000, 100000, [], 'Dental', 0), relief('CHECKUP', 100000, 38800, [], 'Check-ups', 61200), relief('VACCINE', 100000, 0, [], 'Vaccination', 100000),
      relief('FERTILITY', 1000000, 0, [], 'Fertility treatment', 811200), { ...relief('LEARNING', 600000, 0, [], 'Learning support'), status: 'notEligible' },
    ])])
    const [category] = claimCategories(rows, rows, view, 'amount').categories
    expect(category).toMatchObject({ code: 'MEDICAL', name: 'Medical expenses', count: 3, claimedSen: 223800, countedSen: 188800, capSen: 1000000, overSen: 0, sets: [], unused: [{ name: 'Vaccination', capSen: 100000 }] })
    expect(category?.parts.map(p => [p.code, p.claimedSen, p.countedSen, p.capSen, p.leftSen, p.overSen])).toEqual([
      ['DENTAL', 135000, 100000, 100000, 0, 35000], ['MEDICAL', 50000, 50000, null, null, 0], ['CHECKUP', 38800, 38800, 100000, 61200, 0],
    ])
  })
  it('never counts more than the relief above allows, and says what else uses its limit without a claim', () => {
    const rows = [claim({ code: 'DENTAL', amountSen: 100000 }), claim({ code: 'CHECKUP', amountSen: 100000 }), claim({ code: 'LIFE', amountSen: 300000 })]
    const view = totals([
      relief('MEDICAL', 150000, 150000, [relief('DENTAL', 100000, 100000), relief('CHECKUP', 100000, 100000)]),
      relief('LIFE_EPF', 700000, 700000, [relief('EPF', 400000, 400000), relief('LIFE', 300000, 300000)]),
    ])
    const { categories, summary } = claimCategories(rows, rows, view, 'amount')
    expect(categories.map(c => [c.code, c.countedSen, c.overSen, c.elsewhereSen])).toEqual([['LIFE_EPF', 300000, 0, 400000], ['MEDICAL', 150000, 50000, 0]])
    expect(summary.countedSen).toBe(450000)
  })
  it('takes donations and zakat from where the estimate keeps them', () => {
    const rows = [claim({ code: 'DONATION_APPROVED', amountSen: 90000 }), claim({ code: 'GIFT_GOVERNMENT', amountSen: 10000 }), claim({ code: 'ZAKAT', amountSen: 50000 }), claim({ code: 'GONE', amountSen: 700, notCounted: 'Not counted. This relief does not exist in 2026.' })]
    const view = totals([], { donations: { claimedSen: 100000, allowedSen: 70000 }, rebates: { zakatSen: 30000, levySen: 0 } })
    expect(claimCategories(rows, rows, view, 'amount').categories.map(c => [c.code, c.countedSen, c.overSen, c.beyond])).toEqual([
      ['DONATION_APPROVED', 60000, 30000, 'limit'], ['ZAKAT', 30000, 20000, 'tax'], ['GIFT_GOVERNMENT', 10000, 0, null], ['GONE', 0, 0, null],
    ])
  })
})
