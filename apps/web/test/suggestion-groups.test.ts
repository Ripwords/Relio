import { describe, expect, it } from 'vitest'
import { groupSuggestions, tickState, type GroupCandidate } from '../shared/suggestion-groups'

function bill(id: number, patch: Partial<GroupCandidate> = {}): GroupCandidate {
  return {
    id: String(id), year: 2026, code: 'SPORT', issuer: 'Kelab Sukan', amountSen: 1484,
    reasons: ['Same issuer, same amount'], hold: null, claimant: 'self', childId: null, ...patch,
  }
}
const group = (rows: GroupCandidate[]) => groupSuggestions(rows, row => row)
const sizes = (rows: GroupCandidate[]) => group(rows).map(g => g.rows.length)

describe('reviewing repeated suggestions', () => {
  it('keeps the original seven claims and totals in sen', () => {
    const rows = Array.from({ length: 7 }, (_, i) => bill(i))
    expect(group(rows)).toMatchObject([{ rows, repeat: { ids: rows.map(r => r.id), totalSen: 10388, amountSen: 1484 } }])
  })
  it('leaves different amounts visible and preserves first appearance', () => {
    expect(sizes([bill(1), bill(2, { amountSen: 1100 }), bill(3)])).toEqual([2, 1])
  })
  it('separates reasons, reliefs, years, issuers and recipients', () => {
    for (const change of [{ reasons: ['New issuer'] }, { code: 'OTHER' }, { year: 2025 }, { issuer: 'Pusat' }, { childId: 'a' }])
      expect(sizes([bill(1), bill(2, change)])).toEqual([1, 1])
  })
  it('has no disclosure for one claim or an empty list', () => {
    expect(group([bill(1)])).toEqual([{ rows: [bill(1)], repeat: null }])
    expect(group([])).toEqual([])
  })
  it('uses issuerKey for ALL CAPS and suffixes', () => {
    expect(sizes([bill(1), bill(2, { issuer: 'KELAB SUKAN SDN. BHD.' })])).toEqual([2])
  })
  it('never infers a match from missing issuers', () => {
    expect(sizes([null, null, ' ', '---'].map((issuer, i) => bill(i, { issuer })))).toEqual([1, 1, 1, 1])
  })
  it('keeps blocked rows and who questions with no answers on offer individual', () => {
    for (const hold of ['who', 'nobody', 'duplicate'] as const)
      expect(sizes([bill(1), bill(2, { hold }), bill(3, { hold }), bill(4)])).toEqual([2, 1, 1])
  })
  it('asks who repeated bills were for once, apart from the answered ones', () => {
    const ask = { hold: 'who', claimant: null, asks: 'self|spouse' } as const
    expect(sizes([bill(1), bill(2, ask), bill(3, ask), bill(4), bill(5, ask)])).toEqual([2, 3])
    expect(sizes([bill(1, ask), bill(2, { ...ask, asks: 'self|parent' })])).toEqual([1, 1])
    // A claim already given to someone who cannot have it is a different question.
    expect(sizes([bill(1, { ...ask, claimant: 'child' }), bill(2, { ...ask, claimant: 'child' })])).toEqual([1, 1])
  })
  it('reports a mixed box for a partial selection', () => {
    expect([0, 1, 7].map(n => tickState(n, 7))).toEqual([false, 'indeterminate', true])
  })
  it('keeps every claim once in a mixed list of 30', () => {
    const issuers = [null, ' pusat ' + '活動'.repeat(60), 'KELAB SUKAN', 'Kelab Sukan', 'جم', 'جم']
    const rows = Array.from({ length: 30 }, (_, i) => bill(i, { issuer: issuers[i % 6] }))
    expect(sizes(rows)).toEqual([1, 5, 10, 10, 1, 1, 1, 1])
    expect(group(rows).flatMap(g => g.rows.map(r => r.id)).sort()).toEqual(rows.map(r => r.id).sort())
  })
})
