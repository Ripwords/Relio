import { describe, expect, it } from 'vitest'
import { likelyDuplicates, pairOf } from '../shared/duplicates'

type Copy = Parameters<typeof likelyDuplicates>[0][number]
const telco = { key: 'telco mobile' }
const clinic = { key: 'klinik seri' }
let n = 0
const doc = (over: Partial<Copy> = {}): Copy => ({ id: `d${n++}`, kind: 'receipt', documentDate: '2026-03-12', totalSen: 25_00, issuer: telco, pay: null, ...over })
const slip = (over: Partial<NonNullable<Copy['pay']>> = {}) => ({ form: 'payslip' as const, period: '2026-03', grossSen: 7000_00, ...over })
/** Who each document is paired with, by where it is in the list. */
const pairs = (items: Copy[], distinct: [string, string][] = []): number[][] => {
  const found = likelyDuplicates(items, distinct)
  return items.map(d => (found.get(d.id) ?? []).map(id => items.findIndex(i => i.id === id)))
}

describe('the same bill kept twice', () => {
  it('is likely when the issuer, the total and the date are the same', () => {
    expect(pairs([doc(), doc()])).toEqual([[1], [0]])
  })

  it('is likely when the total is the same and the dates are within three days, from the same issuer or with one side unnamed', () => {
    expect(pairs([doc({ documentDate: '2026-03-12' }), doc({ documentDate: '2026-03-15' })])).toEqual([[1], [0]])
    // A phone photo nobody is named on, beside the PDF from the email.
    expect(pairs([doc({ issuer: null, documentDate: '2026-03-13' }), doc()])).toEqual([[1], [0]])
    expect(pairs([doc({ issuer: null }), doc({ issuer: null })])).toEqual([[1], [0]])
    // Across the end of a month and of a year.
    expect(pairs([doc({ documentDate: '2026-02-28' }), doc({ documentDate: '2026-03-02' })])).toEqual([[1], [0]])
    expect(pairs([doc({ documentDate: '2025-12-31' }), doc({ documentDate: '2026-01-01' })])).toEqual([[1], [0]])
  })

  it('pairs every copy with every other when there are three', () => {
    expect(pairs([doc(), doc({ issuer: null }), doc({ documentDate: '2026-03-13' })])).toEqual([[1, 2], [0, 2], [0, 1]])
  })

  it('is likely for two payslips from the same employer for the same month, whatever date is on them', () => {
    const contoso = { key: 'contoso' }
    const pay = (over: Partial<Copy> = {}): Copy => doc({ kind: 'income', issuer: contoso, totalSen: null, documentDate: null, pay: slip(), ...over })
    expect(pairs([pay(), pay()])).toEqual([[1], [0]])
    expect(pairs([pay({ documentDate: '2026-03-28', totalSen: 5870_85 }), pay({ documentDate: '2026-03-31' })])).toEqual([[1], [0]])
    // Another month, another employer, an employer nobody could read, or a month nobody could read.
    expect(pairs([pay(), pay({ pay: slip({ period: '2026-04' }) })])).toEqual([[], []])
    expect(pairs([pay(), pay({ issuer: telco })])).toEqual([[], []])
    expect(pairs([pay({ issuer: null }), pay({ issuer: null })])).toEqual([[], []])
    expect(pairs([pay({ pay: slip({ period: null }) }), pay({ pay: slip({ period: null }) })])).toEqual([[], []])
    // A bonus paid in the same month is another payslip, and so is an EA form.
    expect(pairs([pay(), pay({ pay: slip({ grossSen: 2000_00 }) })])).toEqual([[], []])
    expect(pairs([pay({ totalSen: 5870_85 }), pay({ totalSen: 1800_00, pay: slip({ grossSen: null }) })])).toEqual([[], []])
    expect(pairs([pay(), pay({ pay: slip({ form: 'EA' }) })])).toEqual([[], []])
    // A receipt is not a payslip, even with pay figures left on it from an earlier reading.
    expect(pairs([pay(), pay({ kind: 'receipt' })])).toEqual([[], []])
  })
})

describe('two different bills', () => {
  it('are never paired when a total is missing or nothing', () => {
    expect(pairs([doc({ totalSen: null }), doc()])).toEqual([[], []])
    expect(pairs([doc({ totalSen: null }), doc({ totalSen: null })])).toEqual([[], []])
    expect(pairs([doc({ totalSen: 0 }), doc({ totalSen: 0 })])).toEqual([[], []])
  })

  it('are never paired when the totals differ, even on the same day from the same shop', () => {
    expect(pairs([doc(), doc({ totalSen: 25_10 })])).toEqual([[], []])
  })

  it('are never paired a month apart, so a monthly bill of the same amount is safe', () => {
    const months = ['2026-01-05', '2026-02-05', '2026-03-05', '2026-04-05'].map(documentDate => doc({ documentDate }))
    expect(pairs(months)).toEqual([[], [], [], []])
    // Four days is already too far, with or without a name.
    expect(pairs([doc({ documentDate: '2026-03-12' }), doc({ documentDate: '2026-03-16' })])).toEqual([[], []])
    expect(pairs([doc({ documentDate: '2026-03-12', issuer: null }), doc({ documentDate: '2026-03-20' })])).toEqual([[], []])
  })

  it('are never paired more than seven days apart, payslips included', () => {
    const pay = (documentDate: string): Copy => doc({ kind: 'income', documentDate, totalSen: null, pay: slip() })
    expect(pairs([pay('2026-03-25'), pay('2026-04-02')])).toEqual([[], []])
    expect(pairs([pay('2026-03-25'), pay('2026-04-01')])).toEqual([[1], [0]])
  })

  it('are never paired from different issuers, or without a date', () => {
    expect(pairs([doc(), doc({ issuer: clinic })])).toEqual([[], []])
    expect(pairs([doc({ documentDate: null }), doc()])).toEqual([[], []])
    expect(pairs([doc({ documentDate: null }), doc({ documentDate: null })])).toEqual([[], []])
  })

  it('are never paired once the person has said they are different, in either order', () => {
    const [a, b, c] = [doc(), doc(), doc()]
    expect(pairs([a, b], [[a.id, b.id]])).toEqual([[], []])
    expect(pairs([a, b], [[b.id, a.id]])).toEqual([[], []])
    // The third copy is still a copy of each.
    expect(pairs([a, b, c], [[a.id, b.id]])).toEqual([[2], [2], [0, 1]])
  })

  it('has nothing to say about one document, or none', () => {
    expect(likelyDuplicates([doc()]).size).toBe(0)
    expect(likelyDuplicates([]).size).toBe(0)
  })
})

describe('a pair of documents', () => {
  it('is stored one way round, whichever was named first', () => {
    expect(pairOf('b', 'a')).toEqual({ a: 'a', b: 'b' })
    expect(pairOf('a', 'b')).toEqual({ a: 'a', b: 'b' })
  })
})
