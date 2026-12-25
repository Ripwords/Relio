import { describe, expect, it } from 'vitest'
import { applyChanges, changesSince, checkChanges, describeChange, figuresIn, findRelief, rulesFor, type FigureChange } from '../src/index'

const rules = rulesFor(2026)!
const limit = figuresIn(rules).find(f => f.code === 'LIFESTYLE' && f.field === 'limit')!.value
const next = limit + 500
const words = (n: number): string => n.toLocaleString('en-MY')
const quote = `lifestyle relief is increased to RM${words(next)} for each individual`
const text = `Finance Act\n\nThe amount of   lifestyle\nrelief is increased to RM${words(next)} for each individual, up from RM${words(limit)}. Rate 26%. RM1${words(next)}`
const good: FigureChange = { code: 'LIFESTYLE', field: 'limit', old: limit, new: next, quote }
const reasonFor = (over: Partial<FigureChange>, from = text): string | undefined =>
  checkChanges(rules, [{ ...good, ...over }], from).rejected[0]?.reason

describe('checking a drafted change', () => {
  it('accepts one whose words and figure are in the document, whatever the line breaks', () => {
    expect(checkChanges(rules, [good], text)).toEqual({ accepted: [good], rejected: [] })
  })
  it('rejects words that are not in the document', () => {
    expect(reasonFor({ quote: `sports relief is increased to RM${words(next)}` })).toBe('The quoted words are not in the document.')
  })
  it('rejects a figure that is not in the quoted words', () => {
    expect(reasonFor({ new: next + 1 })).toBe('The new figure is not in the quoted words.')
    expect(reasonFor({ quote: 'relief is increased to', new: next })).toBe('The new figure is not in the quoted words.')
  })
  it('does not find a figure inside a longer one, or take a percentage for ringgit', () => {
    const longer = `The amount is RM1${words(next)} for each individual`
    expect(reasonFor({ quote: longer }, longer)).toBe('The new figure is not in the quoted words.')
    const percent = 'the relief is increased by 26% for each individual'
    expect(reasonFor({ quote: percent, new: 26 }, percent)).toBe('The new figure is not in the quoted words.')
  })
  it('reads millions and Malay percentages', () => {
    const million = 'had pelepasan dinaikkan kepada RM1.5 juta bagi setiap individu'
    expect(checkChanges(rules, [{ ...good, quote: million, new: 1_500_000 }], million).accepted).toHaveLength(1)
    const rate = figuresIn(rules).find(f => f.unit === 'percent')!
    const malay = 'kadar cukai dikurangkan kepada 0.5 peratus bagi individu'
    expect(checkChanges(rules, [{ code: rate.code, field: rate.field, old: rate.value, new: 0.5, quote: malay }], malay).accepted).toHaveLength(1)
  })
  it('rejects unknown reliefs and fields', () => {
    expect(reasonFor({ code: 'HOLIDAYS' })).toBe('This relief is not in the 2026 rules.')
    expect(reasonFor({ field: 'eligibility' })).toBe('This detail cannot be changed from a draft.')
    expect(reasonFor({ code: '__proto__' })).toBe('This relief is not in the 2026 rules.')
  })
  it('rejects a current figure that is not the current figure', () => {
    expect(reasonFor({ old: limit - 1 })).toBe(`The current figure is RM ${words(limit)}, not RM ${words(limit - 1)}.`)
  })
  it('rejects no change, a second change to one figure, and figures the rules cannot hold', () => {
    expect(reasonFor({ new: limit })).toBe('This is already the figure in the rules.')
    expect(checkChanges(rules, [good, good], text).rejected[0]?.reason).toBe('Another change in this draft sets the same figure.')
    const odd = 'approved donations are limited to 12.345% of income in the year'
    expect(checkChanges(rules, [{ code: 'DONATIONS', field: 'share', old: rules.donations.capPercentOfIncome, new: 12.345, quote: odd }], odd).rejected).toHaveLength(1)
  })
  it('rejects quotes too short to mean anything or too long to check', () => {
    expect(reasonFor({ quote: `RM${words(next)}` })).toBe('The quoted words are too short to show what the figure is for.')
    const long = `${quote} ${'and so on '.repeat(100)}`
    expect(reasonFor({ quote: long }, long)).toBe('The quoted words are too long to check.')
  })
})

describe('applying changes', () => {
  it('sets each kind of figure and leaves the original alone', () => {
    for (const figure of figuresIn(rules)) {
      const value = figure.value + 1
      const changed = applyChanges(rules, [{ code: figure.code, field: figure.field, new: value }])
      expect(figuresIn(changed).find(f => f.code === figure.code && f.field === figure.field)?.value, `${figure.code} ${figure.field}`).toBe(value)
    }
    expect(rules).toEqual(rulesFor(2026))
    const cap = findRelief(applyChanges(rules, [good]), 'LIFESTYLE')?.cap
    expect(cap).toEqual({ kind: 'fixed', sen: next * 100 })
  })
  it('describes a change in plain words', () => {
    expect(describeChange(rules, good)).toBe(`Lifestyle: limit goes from RM ${words(limit)} to RM ${words(next)}.`)
  })
  it('lists what changed since a revision, oldest first', () => {
    const later = { ...rules, revision: 3, changes: ['c'], earlier: [{ revision: 1, changes: ['a'] }, { revision: 2, changes: ['b'] }] }
    expect(changesSince(later, 1)).toEqual(['b', 'c'])
    expect(changesSince(later, 2)).toEqual(['c'])
    expect(changesSince(later, 3)).toEqual([])
  })
})
