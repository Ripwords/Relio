import { describe, expect, it } from 'vitest'
import { figuresIn, hasFigure, passagesOf, plain, sameFigures, sourceOf } from '../src/figures'

const values = (text: string): number[] => figuresIn(plain(text)).map(f => f.value)

describe('reading figures', () => {
  it('reads thousands written with commas, spaces or nothing as one figure', () => {
    for (const text of ['RM 3,000', 'RM3000', '3,000.00', 'RM3 000', '3\u00A0000', '3\u202F000', '３,０００', '3,000*']) expect(values(text), text).toEqual([3000])
    expect(values('RM1 250 000 a year')).toEqual([1_250_000])
    expect(values('30.00')).toEqual([30])
    expect(values('3,000 1')).toEqual([3000, 1])
  })
  it('never reads the first group of a spaced figure as the whole of it', () => {
    expect(hasFigure('Self relief is RM3 000', 3, 'rm')).toBe(false)
    expect(hasFigure('Self relief is RM3 000', 3000, 'rm')).toBe(true)
  })
  it('does not take a bare year for ringgit', () => {
    expect(hasFigure('For year of assessment 2025', 2025, 'rm')).toBe(false)
    expect(hasFigure('From 1 January 2026 the limit is 2,026', 2026, 'rm')).toBe(true)
    expect(hasFigure('The limit is RM2025', 2025, 'rm')).toBe(true)
    expect(hasFigure('A limit of 2500 applies', 2500, 'rm')).toBe(true)
  })
  it('keeps ringgit and per cent apart', () => {
    expect(hasFigure('7 per cent of RM7', 7, 'percent')).toBe(true)
    expect(hasFigure('RM7', 7, 'percent')).toBe(false)
    expect(hasFigure('7%', 7, 'rm')).toBe(false)
    expect(hasFigure('RM2 million', 2_000_000, 'rm')).toBe(true)
  })
})

describe('comparing two readings of a page', () => {
  it('tells 3,000 from 30.00, which hold the same digits', () => {
    expect(sameFigures('3,000 (Restricted)')).not.toBe(sameFigures('30.00 (Restricted)'))
    expect(sameFigures('3,000')).not.toBe(sameFigures('300.0'))
    expect(sameFigures('30.5')).not.toBe(sameFigures('305'))
  })
  it('takes the same amount written another way as the same', () => {
    for (const text of ['3,000.00 (Restricted)', '3 000 (Restricted)', '3\u00A0000 (Restricted)', '3000 (Restricted)']) expect(sameFigures(text), text).toBe(sameFigures('3,000 (Restricted)'))
  })
})

describe('rows and sentences', () => {
  const table = 'Reliefs\n\nPet care: 9,000\nReading glasses for a child aged 6\nyears and below: 3,000 (Restricted)\nMusic lessons: 500. Sheet music is not covered; No. 2 of the list applies. See 1. Books 2. Strings'
  const source = sourceOf(table)
  it('keeps the text as one line, the way a quote is looked for', () => {
    expect(source.text).toBe(plain(table))
  })
  it('cuts a quote where a row or a sentence ends, but not where a line is only wrapped', () => {
    expect(passagesOf(plain('Pet care: 9,000 Reading glasses for a child aged 6 years and below: 3,000 (Restricted)'), source)).toEqual([
      'Pet care: 9,000', 'Reading glasses for a child aged 6 years and below: 3,000 (Restricted)',
    ])
    expect(passagesOf(plain('Music lessons: 500. Sheet music is not covered; No. 2 of the list applies. See 1. Books 2. Strings'), source)).toEqual([
      'Music lessons: 500.', 'Sheet music is not covered;', 'No. 2 of the list applies.', 'See 1. Books 2. Strings',
    ])
  })
  it('gives a quote that is not in the text back as its sentences', () => {
    expect(passagesOf('One thing. Another thing', source)).toEqual(['One thing.', 'Another thing'])
  })
})
