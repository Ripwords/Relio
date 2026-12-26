import { describe, expect, it } from 'vitest'
import { BIN_AT_ONCE, candidatePairs, copiesOf, copyGroups, likelyDuplicates, pairOf } from '../shared/duplicates'

type Copy = Parameters<typeof likelyDuplicates>[0][number]
const telco = { key: 'telco mobile' }
const clinic = { key: 'klinik seri' }
let n = 0
const doc = (over: Partial<Copy> = {}): Copy => ({ id: `d${n++}`, kind: 'receipt', documentDate: '2026-03-12', totalSen: 25_00, issuer: telco, pay: null, ...over })
const slip = (over: Partial<NonNullable<Copy['pay']>> = {}) => ({ form: 'payslip' as const, period: '2026-03', grossSen: 7000_00, pcbSen: 317_50, epfSen: 770_00, socsoSen: 41_65, ...over })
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
    // A different amount paid out with different deductions is a second payslip, such as pay in two parts.
    expect(pairs([pay({ totalSen: 3000_00 }), pay({ totalSen: 2900_00, pay: slip({ pcbSen: 100_00 }) })])).toEqual([[], []])
    // With the same pay, tax, EPF and SOCSO it is more likely one payslip read twice, so the person is asked.
    expect(pairs([pay({ totalSen: 5870_85 }), pay({ totalSen: 7000_00 })])).toEqual([[1], [0]])
    expect(pairs([pay({ totalSen: 5870_85, pay: slip({ socsoSen: null }) }), pay({ totalSen: 5000_00, pay: slip({ socsoSen: null }) })])).toEqual([[1], [0]])
    // Nothing but the amount paid out was read from either: there is nothing to say they are one.
    const bare = { grossSen: null, pcbSen: null, epfSen: null, socsoSen: null }
    expect(pairs([pay({ totalSen: 5870_85, pay: slip(bare) }), pay({ totalSen: 5000_00, pay: slip(bare) })])).toEqual([[], []])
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

describe('a year with thousands of documents', () => {
  const contoso = { key: 'contoso' }

  it('compares only documents that share a total, or a payslip month from one employer', () => {
    const many = Array.from({ length: 3000 }, (_, i) => doc({ totalSen: 1_00 + i, documentDate: `2026-${String(i % 12 + 1).padStart(2, '0')}-${String(i % 28 + 1).padStart(2, '0')}` }))
    expect([...candidatePairs(many)]).toEqual([])
    const started = performance.now()
    expect(likelyDuplicates(many).size).toBe(0)
    // Every pair would be four and a half million comparisons. This bound is generous: it only has to catch that.
    expect(performance.now() - started).toBeLessThan(1000)
  })

  it('still finds the copies among them, each pair looked at once', () => {
    const many = Array.from({ length: 3000 }, (_, i) => doc({ totalSen: 1_00 + i, documentDate: '2026-03-12' }))
    const pay = (over: Partial<Copy> = {}): Copy => doc({ kind: 'income', issuer: contoso, totalSen: null, documentDate: null, pay: slip(), ...over })
    // The same bill twice, and a payslip twice that also carries the same total.
    const [a, b, c, d] = [many[10]!, doc({ totalSen: many[10]!.totalSen, issuer: null }), pay({ totalSen: 5870_85 }), pay({ totalSen: 5870_85 })]
    const items = [c, ...many.slice(0, 1500), b, ...many.slice(1500), d]
    const index = (copy: Copy): number => items.indexOf(copy)
    expect([...candidatePairs(items)]).toEqual([[index(c), index(d)], [index(a), index(b)]])
    expect([...likelyDuplicates(items)]).toEqual([[c.id, [d.id]], [a.id, [b.id]], [b.id, [a.id]], [d.id, [c.id]]])
  })

  it('lists the others in the order given, however they were found', () => {
    const pay = (over: Partial<Copy> = {}): Copy => doc({ kind: 'income', issuer: contoso, totalSen: null, documentDate: null, pay: slip(), ...over })
    // The first is like the second by its total and like the third by its month.
    const items = [pay({ totalSen: 5870_85, documentDate: '2026-03-28' }), pay({ kind: 'receipt', totalSen: 5870_85, documentDate: '2026-03-28' }), pay()]
    expect(pairs(items)).toEqual([[1, 2], [0], [0]])
    expect(pairs([...items].reverse())).toEqual([[2], [2], [0, 1]])
  })
})

describe('a pair of documents', () => {
  it('is stored one way round, whichever was named first', () => {
    expect(pairOf('b', 'a')).toEqual({ a: 'a', b: 'b' })
    expect(pairOf('a', 'b')).toEqual({ a: 'a', b: 'b' })
  })
})

describe('the copies of one bill, as one group', () => {
  const linked = (id: string, ...duplicateOf: string[]) => ({ id, duplicateOf })

  it('is every document tied to another, directly or through a copy between them', () => {
    // a looks like b, and b like c: all three are one bill, though a and c were never matched.
    const groups = copyGroups([linked('a', 'b'), linked('x'), linked('b', 'a', 'c'), linked('c', 'b'), linked('p', 'q'), linked('q', 'p')])
    expect(groups.get('a')).toEqual(['a', 'b', 'c'])
    expect(groups.get('c')).toBe(groups.get('a'))
    expect(groups.get('p')).toEqual(['p', 'q'])
    expect(groups.has('x')).toBe(false)
    expect(new Set(groups.values()).size).toBe(2)
  })

  it('counts a copy that is not listed, such as one filed under another year', () => {
    const groups = copyGroups([linked('a', 'elsewhere', 'b'), linked('b', 'a', 'elsewhere')])
    expect(groups.get('a')).toEqual(['a', 'elsewhere', 'b'])
    expect(groups.get('elsewhere')).toBe(groups.get('a'))
    expect(copyGroups([]).size).toBe(0)
  })

  it('names on each document every other copy of its bill, in the order given, and leaves out what the person said is different', () => {
    const [a, b, c, x] = [doc({ documentDate: '2026-03-01' }), doc({ documentDate: '2026-03-04' }), doc({ documentDate: '2026-03-07' }), doc({ totalSen: 99_00 })]
    // The first and the third are six days apart: never matched with each other, and still one bill through the second.
    expect([...likelyDuplicates([a, b, c, x])]).toEqual([[a.id, [b.id]], [b.id, [a.id, c.id]], [c.id, [b.id]]])
    expect([...copiesOf([a, b, c, x])]).toEqual([[a.id, [b.id, c.id]], [b.id, [a.id, c.id]], [c.id, [a.id, b.id]]])
    expect([...copiesOf([c, x, a, b])]).toEqual([[c.id, [a.id, b.id]], [a.id, [c.id, b.id]], [b.id, [c.id, a.id]]])
    expect([...copiesOf([a, b, c], [[c.id, b.id]])]).toEqual([[a.id, [b.id]], [b.id, [a.id]]])
    expect([...copiesOf([a, b, c], [[a.id, b.id], [b.id, c.id]])]).toEqual([])
    expect(copiesOf([]).size).toBe(0)
  })

  it('never names a document the person said is different, though a third copy looks like both', () => {
    const [a, c] = [doc(), doc()]
    expect([...copiesOf([a, c], [[a.id, c.id]])]).toEqual([])
    // Added later, and like both of them.
    const b = doc()
    expect([...copiesOf([a, c, b], [[c.id, a.id]])]).toEqual([[a.id, [b.id]], [c.id, [b.id]], [b.id, [a.id, c.id]]])
  })

  it('names only what is within seven days of the document itself, so a bill paid every day is never one group', () => {
    // RM 5 parking from the same operator, every day of a month.
    const days = Array.from({ length: 30 }, (_, i) => doc({ totalSen: 5_00, documentDate: `2026-04-${String(i + 1).padStart(2, '0')}` }))
    const found = copiesOf(days)
    expect(found.size).toBe(30)
    for (const [at, day] of days.entries()) {
      const near = days.filter((other, n) => n !== at && Math.abs(n - at) <= 7).map(other => other.id)
      expect(found.get(day.id)).toEqual(near)
    }
    expect(Math.max(...[...found.values()].map(list => list.length))).toBe(14)
    expect(found.get(days[0]!.id)).toHaveLength(7)
  })

  it('never ties two known issuers through a copy that names none', () => {
    const [x, bare, y] = [doc(), doc({ issuer: null }), doc({ issuer: clinic })]
    expect([...copiesOf([x, bare, y])]).toEqual([[x.id, [bare.id]], [bare.id, [x.id, y.id]], [y.id, [bare.id]]])
  })

  it('names the same copies on both sides, whatever the mix', () => {
    const mixed = [
      doc({ documentDate: '2026-03-01' }), doc({ documentDate: '2026-03-03', issuer: null }), doc({ documentDate: '2026-03-05', issuer: clinic }),
      doc({ documentDate: '2026-03-08', issuer: null }), doc({ documentDate: '2026-03-10' }), doc({ documentDate: '2026-03-12', issuer: clinic }),
    ]
    const found = copiesOf(mixed, [[mixed[1]!.id, mixed[3]!.id]])
    for (const [id, others] of found) {
      expect(others.length).toBeGreaterThan(0)
      for (const other of others) expect(found.get(other)).toContain(id)
    }
    expect(found.get(mixed[1]!.id)).not.toContain(mixed[3]!.id)
    expect(found.get(mixed[0]!.id)).not.toContain(mixed[2]!.id)
    expect(found.get(mixed[0]!.id)).not.toContain(mixed[4]!.id)
  })

  it('caps what one press may move', () => {
    expect(BIN_AT_ONCE).toBe(20)
  })
})
