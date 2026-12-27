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

describe('a regular bill, the same amount from the same issuer on four or more dates within seven days', () => {
  const parking = { key: 'parkir sentral' }
  const ticket = (day: number, over: Partial<Copy> = {}): Copy => doc({ totalSen: 5_00, issuer: parking, documentDate: `2026-04-${String(day).padStart(2, '0')}`, ...over })
  const none = (items: Copy[]): number[][] => items.map(() => [])
  /** Every document is in the list of each one it lists. */
  const bothWays = (found: Map<string, string[]>): void => {
    for (const [id, others] of found) for (const other of others) expect(found.get(other)).toContain(id)
  }

  it('is not marked at all when every receipt has its own date', () => {
    const days = Array.from({ length: 12 }, (_, i) => ticket(i + 1))
    expect(pairs(days)).toEqual(none(days))
    expect(copiesOf(days).size).toBe(0)
  })

  it('is seen on four days in a row, and not on three', () => {
    const four = [ticket(1), ticket(2), ticket(3), ticket(4)]
    expect(pairs(four)).toEqual(none(four))
    expect(copiesOf(four).size).toBe(0)
    const three = [ticket(1), ticket(2), ticket(3)]
    expect(pairs(three)).toEqual([[1, 2], [0, 2], [0, 1]])
    expect([...copiesOf(three)]).toEqual([[three[0]!.id, [three[1]!.id, three[2]!.id]], [three[1]!.id, [three[0]!.id, three[2]!.id]], [three[2]!.id, [three[0]!.id, three[1]!.id]]])
  })

  it('is not one bill kept three times with dates that drift: the 1st, the 4th and the 7th are copies of each other', () => {
    const [a, b, c] = [ticket(1), ticket(4), ticket(7)]
    expect(pairs([a, b, c])).toEqual([[1], [0, 2], [1]])
    expect([...copiesOf([a, b, c])]).toEqual([[a.id, [b.id, c.id]], [b.id, [a.id, c.id]], [c.id, [a.id, b.id]]])
  })

  it('is not a bill, a photo of it read a day off, and a second bill that week', () => {
    const [pdf, photo, second] = [ticket(3), ticket(4), ticket(8)]
    expect(pairs([pdf, photo, second])).toEqual([[1], [0], []])
    expect([...copiesOf([pdf, photo, second])]).toEqual([[pdf.id, [photo.id]], [photo.id, [pdf.id]]])
  })

  it('is not a fee paid every week: a copy dated a day late stays marked when next week\'s receipt comes', () => {
    const before = [ticket(1), ticket(8), ticket(15), ticket(16)]
    expect(pairs(before)).toEqual([[], [], [3], [2]])
    const after = [...before, ticket(22)]
    expect(pairs(after)).toEqual([[], [], [3], [2], []])
    expect([...copiesOf(after)]).toEqual([[before[2]!.id, [before[3]!.id]], [before[3]!.id, [before[2]!.id]]])
    // And the week after that.
    expect(pairs([...after, ticket(29)])).toEqual([[], [], [3], [2], [], []])
  })

  it('is marked only between the receipts that share a date', () => {
    const days = Array.from({ length: 12 }, (_, i) => ticket(i + 1))
    const again = ticket(5)
    const items = [...days, again]
    expect([...likelyDuplicates(items)]).toEqual([[days[4]!.id, [again.id]], [again.id, [days[4]!.id]]])
    // The notice on either lists only the other, not the days around it.
    expect([...copiesOf(items)]).toEqual([[days[4]!.id, [again.id]], [again.id, [days[4]!.id]]])
  })

  it('is seen on four dates no more than seven days apart, whatever lies between them', () => {
    const spread = [ticket(1), ticket(3), ticket(5), ticket(8)]
    expect(pairs(spread)).toEqual(none(spread))
    // Eight days from the first to the last: no seven days hold four of them.
    expect(pairs([ticket(1), ticket(3), ticket(6), ticket(9)])).toEqual([[1], [0, 2], [1, 3], [2]])
    // A class on Monday and Wednesday is three dates in any seven days, so its receipts stay marked.
    expect(pairs([ticket(6), ticket(8), ticket(13), ticket(15)])).toEqual([[1], [0], [3], [2]])
  })

  it('goes by the seven days that hold both documents, not by a busy week next to them', () => {
    // The 9th to the 12th are a regular bill. The 1st and the 2nd are not in any seven days with four dates.
    const items = [ticket(1), ticket(2), ticket(9), ticket(10), ticket(11), ticket(12)]
    expect(pairs(items)).toEqual([[1], [0], [], [], [], []])
    // The 5th and the 6th share seven days with the 9th to the 12th: the 6th to the 12th hold five dates, the 5th to the 12th hold both.
    const near = [ticket(5), ticket(6), ticket(10), ticket(11), ticket(12)]
    expect(pairs(near)).toEqual(none(near))
    // The 4th and the 5th do not: the 4th to the 11th hold three dates, and so do the 5th to the 12th.
    expect(pairs([ticket(4), ticket(5), ticket(11), ticket(12), ticket(13), ticket(14)])).toEqual([[1], [0], [], [], [], []])
  })

  it('is not seen in dates further apart: a monthly bill and a photo of it dated a day late are still marked', () => {
    const months = [doc({ totalSen: 5_00, issuer: parking, documentDate: '2026-03-12' }), ticket(12), ticket(13), doc({ totalSen: 5_00, issuer: parking, documentDate: '2026-05-12' })]
    expect(pairs(months)).toEqual([[], [2], [1], []])
    // Eight days from the first to the last.
    expect(pairs([ticket(1), ticket(6), ticket(9)])).toEqual([[], [2], [1]])
  })

  it('needs four dates: a bill and its photo dated a day off are still marked', () => {
    expect(pairs([ticket(1), ticket(2)])).toEqual([[1], [0]])
    // Five documents, three dates.
    expect(pairs([ticket(1), ticket(2), ticket(2), ticket(3), ticket(3)])).toEqual([[1, 2, 3, 4], [0, 2, 3, 4], [0, 1, 3, 4], [0, 1, 2, 4], [0, 1, 2, 3]])
    // Another amount, or another issuer, on the fourth date does not make it regular.
    expect(pairs([ticket(1), ticket(2), ticket(3), ticket(4, { totalSen: 6_00 })])).toEqual([[1, 2], [0, 2], [0, 1], []])
    expect(pairs([ticket(1), ticket(2), ticket(3), ticket(4, { issuer: clinic })])).toEqual([[1, 2], [0, 2], [0, 1], []])
  })

  it('leaves documents that name no issuer to the rules they had', () => {
    const bare = [1, 2, 3, 4].map(day => ticket(day, { issuer: null }))
    expect(pairs(bare)).toEqual([[1, 2, 3], [0, 2, 3], [0, 1, 3], [0, 1, 2]])
    // Unnamed photos do not count towards the four dates either.
    expect(pairs([ticket(1), ticket(2), ticket(3), ticket(4, { issuer: null })])).toEqual([[1, 2, 3], [0, 2, 3], [0, 1, 3], [0, 1, 2]])
    // A photo that names nobody is still held against the regular bills near it, and they are not tied to each other through it.
    const [a, b, c, d, photo] = [ticket(1), ticket(2), ticket(3), ticket(4), ticket(2, { issuer: null })]
    expect(pairs([a, b, c, d, photo])).toEqual([[4], [4], [4], [4], [0, 1, 2, 3]])
    expect([...copiesOf([a, b, c, d, photo])]).toEqual([[a.id, [photo.id]], [b.id, [photo.id]], [c.id, [photo.id]], [d.id, [photo.id]], [photo.id, [a.id, b.id, c.id, d.id]]])
  })

  it('leaves payslips to their own rule', () => {
    const pay = (documentDate: string): Copy => doc({ kind: 'income', documentDate, totalSen: 5870_85, pay: slip() })
    // One month's payslip kept four times, each read with another date.
    expect(pairs([pay('2026-03-26'), pay('2026-03-27'), pay('2026-03-28'), pay('2026-03-30')])).toEqual([[1, 2, 3], [0, 2, 3], [0, 1, 3], [0, 1, 2]])
  })

  it('still goes by what the person said is different', () => {
    const days = [ticket(1), ticket(2), ticket(3), ticket(4)]
    const [again, third] = [ticket(2), ticket(2)]
    const items = [...days, again, third]
    expect(pairs(items, [[again.id, days[1]!.id]])).toEqual([[], [5], [], [], [5], [1, 4]])
    expect([...copiesOf(items, [[again.id, days[1]!.id]])]).toEqual([[days[1]!.id, [third.id]], [again.id, [third.id]], [third.id, [days[1]!.id, again.id]]])
    expect(copiesOf(items, [[again.id, days[1]!.id], [third.id, days[1]!.id], [third.id, again.id]]).size).toBe(0)
  })

  it('lists the same copies on both sides over a mix of regular weeks, drifting copies, photos and other issuers', () => {
    const mixed = [
      // A regular week, with one day kept twice and a photo of another.
      ticket(1), ticket(2), ticket(3), ticket(4), ticket(5), ticket(3), ticket(4, { issuer: null }),
      // Another issuer's bill kept three times with dates that drift, and two more of its bills on the days of the regular week.
      ticket(14, { issuer: clinic }), ticket(17, { issuer: clinic }), ticket(20, { issuer: clinic }), ticket(2, { issuer: clinic }), ticket(3, { issuer: clinic }),
      // Another amount, and one with no date.
      ticket(15, { totalSen: 6_00 }), ticket(1, { documentDate: null }),
      // The end of one regular week and the start of the next.
      ticket(8), ticket(9), ticket(11), ticket(12),
    ]
    for (const items of [mixed, [...mixed].reverse(), mixed.filter((_, at) => at % 3 !== 1)]) {
      for (const said of [[], [[mixed[2]!.id, mixed[5]!.id]], [[mixed[7]!.id, mixed[8]!.id], [mixed[6]!.id, mixed[3]!.id]]] as [string, string][][]) {
        const [like, copies] = [likelyDuplicates(items, said), copiesOf(items, said)]
        bothWays(like)
        bothWays(copies)
        for (const others of copies.values()) expect(others.length).toBeGreaterThan(0)
        // Everything a document looks like is on its notice.
        for (const [id, others] of like) expect(copies.get(id)).toEqual(expect.arrayContaining(others))
      }
    }
    const found = copiesOf(mixed)
    const at = (id: string): number => mixed.findIndex(d => d.id === id)
    // The regular week: only the day kept twice, and the photo against the days near it.
    expect((found.get(mixed[2]!.id) ?? []).map(at)).toEqual([5, 6])
    expect((found.get(mixed[0]!.id) ?? []).map(at)).toEqual([6])
    for (const day of [14, 15, 16, 17]) expect(found.has(mixed[day]!.id)).toBe(false)
    // The 14th, the 17th and the 20th are one bill.
    expect((found.get(mixed[7]!.id) ?? []).map(at)).toEqual([8, 9])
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

describe('two papers that show they are different', () => {
  const insurer = { key: 'contoh life' }
  /** A yearly premium statement: one policy's premiums, which add up to its total. */
  const statement = (over: Partial<Copy> = {}): Copy => doc({ issuer: insurer, documentDate: '2025-12-31', totalSen: 2400_00, ...over })
  const [lifeAndMedical, educationAndMedical] = [[900_10, 1499_90], [1100_40, 1299_60]]

  it('are two policies when their premiums are split differently, though the insurer, the date and the total are the same', () => {
    const items = [statement({ claimed: lifeAndMedical }), statement({ claimed: educationAndMedical })]
    expect(pairs(items)).toEqual([[], []])
    expect([...copiesOf(items).values()].flat()).toEqual([])
  })

  it('are still held against each other when the split is the same, in whatever order, or when either has no claims', () => {
    expect(pairs([statement({ claimed: lifeAndMedical }), statement({ claimed: [...lifeAndMedical].reverse() })])).toEqual([[1], [0]])
    expect(pairs([statement({ claimed: lifeAndMedical }), statement()])).toEqual([[1], [0]])
    expect(pairs([statement({ claimed: lifeAndMedical }), statement({ claimed: [] })])).toEqual([[1], [0]])
    expect(pairs([statement(), statement()])).toEqual([[1], [0]])
  })

  it('never goes by a split that does not add up to the total: one amount misread on a photo is still the same paper', () => {
    expect(pairs([statement({ claimed: lifeAndMedical }), statement({ claimed: [900_10, 1499_40] })])).toEqual([[1], [0]])
    // A claim somebody changed, or one for part of the bill only, says nothing either.
    expect(pairs([doc({ claimed: [25_00] }), doc({ claimed: [20_00] })])).toEqual([[1], [0]])
    expect(pairs([doc({ claimed: [25_00] }), doc({ claimed: [25_00] })])).toEqual([[1], [0]])
  })

  it('are different when each prints a reference, and not the same one', () => {
    const items = [statement({ reference: 'POL-1001' }), statement({ reference: 'POL-1002' })]
    expect(pairs(items)).toEqual([[], []])
    expect([...copiesOf(items).values()].flat()).toEqual([])
  })

  it('are still held against each other with the same reference, however it is spaced or cased, or when only one was read', () => {
    expect(pairs([statement({ reference: 'POL-1001' }), statement({ reference: 'pol 1001' })])).toEqual([[1], [0]])
    expect(pairs([statement({ reference: 'POL-1001' }), statement()])).toEqual([[1], [0]])
    expect(pairs([statement({ reference: 'POL-1001' }), statement({ reference: null })])).toEqual([[1], [0]])
    // A reference of nothing but punctuation is no reference.
    expect(pairs([statement({ reference: 'POL-1001' }), statement({ reference: ' - ' })])).toEqual([[1], [0]])
  })

  it('are different by either sign alone, and one paper with one reference and one split is still one paper', () => {
    expect(pairs([statement({ reference: 'POL-1001', claimed: lifeAndMedical }), statement({ reference: 'POL-1002', claimed: lifeAndMedical })])).toEqual([[], []])
    expect(pairs([statement({ reference: 'POL-1001', claimed: lifeAndMedical }), statement({ reference: 'POL-1001', claimed: lifeAndMedical })])).toEqual([[1], [0]])
  })

  it('does not tie two policies through a photo that looks like both', () => {
    // The photo has no claims and no reference, so it may be either statement. The two statements are never each other's copy.
    const items = [statement({ claimed: lifeAndMedical }), statement({ issuer: null }), statement({ claimed: educationAndMedical })]
    expect(pairs(items)).toEqual([[1], [0, 2], [1]])
    const copies = copiesOf(items)
    expect(items.map(d => (copies.get(d.id) ?? []).map(id => items.findIndex(i => i.id === id)))).toEqual([[1], [0, 2], [1]])
  })

  it('leaves two policies apart however the list is ordered, and compares nothing twice', () => {
    const items = [statement({ claimed: educationAndMedical }), statement({ claimed: lifeAndMedical })]
    expect(pairs(items)).toEqual([[], []])
    expect([...candidatePairs(items)]).toEqual([[0, 1]])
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
    // RM 5 parking every day of a month, on photos that name nobody: nothing says it is a regular bill.
    const days = Array.from({ length: 30 }, (_, i) => doc({ totalSen: 5_00, issuer: null, documentDate: `2026-04-${String(i + 1).padStart(2, '0')}` }))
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
