import { describe, expect, it } from 'vitest'
import { GIVE_UP_AFTER, SORT_AT_LEAST, documentsToSort, failureOf, noneRead, outcomeOf, payslipsToRead, readSummary, sendsNext, sortedAs, tally, type ReadTally } from '../app/utils/read-many'
import type { DocumentItem } from '../server/services/documents'
import { roleOf } from '../shared/records'

let n = 0
function doc(over: Partial<DocumentItem> = {}): DocumentItem {
  const item = {
    id: String(n++), year: 2026, fileName: 'Payslip.pdf', mime: 'application/pdf', kind: 'income' as const, vendor: null, documentDate: '2026-03-28', totalSen: null, invoiceUrl: null,
    receivedOn: '2026-03-29', binnedAt: null, damaged: false, claims: [], sources: [], pay: null, reliefs: [], issuer: null, duplicateOf: [], ...over,
  }
  return { ...item, role: over.role ?? roleOf(item) }
}
const figures = { form: 'payslip' as const, period: '2026-03', year: 2026, employer: null, grossSen: 7000_00, pcbSen: 317_50, epfSen: null, socsoSen: null, basicSen: null, employerTaxNo: null, employerEpfNo: null, detailsRead: true }
const none: ReadTally = { read: 0, empty: 0, locked: 0, failed: 0, moved: 0, left: 0, claims: 0, payslips: 0, unclaimed: 0 }

describe('which payslips one press reads', () => {
  it('takes the income documents that have no figures yet, and nothing else', () => {
    const unread = [doc(), doc({ documentDate: null })]
    const items = [
      unread[0]!, doc({ pay: figures }), doc({ pay: { ...figures, form: 'EA', period: null } }), doc({ damaged: true }), doc({ binnedAt: '2026-04-01T00:00:00.000Z' }),
      doc({ kind: 'receipt' }), doc({ kind: 'tax' }), doc({ kind: 'other' }), doc({ kind: null }), unread[1]!,
    ]
    expect(payslipsToRead(items, new Set())).toEqual(unread.map(d => d.id))
    expect(payslipsToRead([], new Set())).toEqual([])
  })

  it('takes a payslip read before basic salary and the employer\u2019s number were kept, so one press fills them in', () => {
    const old = doc({ pay: { ...figures, detailsRead: false } })
    const items = [old, doc({ pay: figures }), doc({ pay: { ...figures, form: 'EA', period: null, detailsRead: false } }), doc({ pay: { ...figures, detailsRead: false }, binnedAt: '2026-04-01T00:00:00.000Z' })]
    expect(payslipsToRead(items, new Set())).toEqual([old.id])
    expect(payslipsToRead(items, new Set([old.id]))).toEqual([])
  })

  it('does not offer again what was locked or had no figures the last time', () => {
    const [a, b, c] = [doc(), doc(), doc()]
    expect(payslipsToRead([a, b, c], new Set([b.id]))).toEqual([a.id, c.id])
  })
})

describe('how one reading went', () => {
  it('counts as read only when pay figures came back', () => {
    const pay = { employer: null, form: 'payslip' as const, year: 2026, period: '2026-03', totalSen: null, pcbSen: 317_50, epfSen: null, socsoSen: null }
    expect(outcomeOf({ pay })).toBe('read')
    expect(outcomeOf({ pay: { ...pay, pcbSen: null } })).toBe('empty')
    expect(outcomeOf({ pay: null })).toBe('empty')
  })

  it('tells a locked file from any other failure', () => {
    expect(failureOf(423)).toBe('locked')
    expect([failureOf(502), failureOf(409), failureOf(undefined)]).toEqual(['failed', 'failed', 'failed'])
  })

  it('adds each one up, and notes a document that moved to another year', () => {
    let t = tally(none, 'read', false)
    t = tally(t, 'read', true)
    t = tally(t, 'locked', false)
    t = tally(t, 'failed', false)
    t = tally(t, 'empty', false)
    expect(t).toEqual({ ...none, read: 2, empty: 1, locked: 1, failed: 1, moved: 1 })
    expect(none).toEqual(noneRead())
  })

  it('gives up after a few failures in a row, not after one', () => {
    expect(GIVE_UP_AFTER).toBe(3)
  })
})

describe('whether the next document is sent', () => {
  const going = { stopped: false, left: false, failures: 0 }

  it('sends it while the page is open, nobody pressed Stop and the service answers', () => {
    expect(sendsNext(going)).toBe(true)
    expect(sendsNext({ ...going, failures: GIVE_UP_AFTER - 1 })).toBe(true)
  })

  it('sends nothing more once the person has left the page, where the progress and the Stop button were', () => {
    expect(sendsNext({ ...going, left: true })).toBe(false)
  })

  it('sends nothing more after Stop, or after failures in a row', () => {
    expect(sendsNext({ ...going, stopped: true })).toBe(false)
    expect(sendsNext({ ...going, failures: GIVE_UP_AFTER })).toBe(false)
  })
})

describe('the one summary at the end', () => {
  it('says how many were read, and what to do about each one that was not', () => {
    expect(readSummary({ ...none, read: 8, locked: 1 })).toBe('8 read. 1 needs its password: open it to type it.')
    expect(readSummary({ ...none, read: 9 })).toBe('9 read.')
    expect(readSummary({ ...none, read: 5, locked: 2, failed: 1, empty: 1 }))
      .toBe('5 read. 2 need their passwords: open each one to type it. 1 had no pay figures on it. 1 could not be read: press the button to try again.')
    expect(readSummary({ ...none, failed: 2, empty: 3 })).toBe('None read. 3 had no pay figures on them. 2 could not be read: press the button to try again.')
  })

  it('says how many are left when it was stopped, and when some moved to another year', () => {
    expect(readSummary({ ...none, read: 3, left: 6 })).toBe('3 read. Stopped with 6 left.')
    expect(readSummary({ ...none, read: 3, moved: 2 })).toBe('3 read. 2 were for another year and are in its records now.')
    expect(readSummary({ ...none, read: 1, moved: 1 })).toBe('1 read. It was for another year and is in its records now.')
  })
})

describe('which documents one press of "Read N documents for me" reads', () => {
  it('takes what nobody has sorted, and nothing that is sorted, damaged, binned or from the tax office', () => {
    const unsorted = [doc({ kind: null }), doc({ kind: null, vendor: 'KEDAI RUNCIT SERI MAJU SDN. BHD.', fileName: 'IMG_0001.jpg', mime: 'image/jpeg' })]
    const items = [
      unsorted[0]!, doc({ kind: 'receipt' }), doc({ kind: 'income' }), doc({ kind: 'tax' }), doc({ kind: 'other' }),
      doc({ kind: null, damaged: true }), doc({ kind: null, binnedAt: '2026-04-01T00:00:00.000Z' }),
      doc({ kind: null, issuer: { key: 'lhdn', name: 'LHDN' } }), unsorted[1]!,
    ]
    expect(items.map(d => d.role).filter(r => r === 'unsorted')).toHaveLength(3)
    expect(documentsToSort(items, new Set())).toEqual(unsorted.map(d => d.id))
    expect(documentsToSort([], new Set())).toEqual([])
  })

  it('does not offer again one that turned out to be locked', () => {
    const [a, b, c] = [doc({ kind: null }), doc({ kind: null }), doc({ kind: null })]
    expect(documentsToSort([a, b, c], new Set([a.id]))).toEqual([b.id, c.id])
  })

  it('takes the short rows Home has, by the same rule', () => {
    expect(documentsToSort([{ id: 'a', role: 'unsorted', binnedAt: null }, { id: 'b', role: 'damaged', binnedAt: null }], new Set())).toEqual(['a'])
  })

  it('is one button only from two documents up', () => {
    expect(SORT_AT_LEAST).toBe(2)
  })
})

describe('what a document turned out to be', () => {
  it('counts its suggested claims, whether it is a payslip, and a receipt no relief was found for', () => {
    expect(sortedAs({ kind: 'receipt', claimIds: ['a', 'b'] })).toEqual({ claims: 2, payslip: false, unclaimed: false })
    expect(sortedAs({ kind: 'receipt', claimIds: [] })).toEqual({ claims: 0, payslip: false, unclaimed: true })
    expect(sortedAs({ kind: 'income', claimIds: [] })).toEqual({ claims: 0, payslip: true, unclaimed: false })
    expect(sortedAs({ kind: 'tax', claimIds: [] })).toEqual({ claims: 0, payslip: false, unclaimed: false })
    expect(sortedAs({ kind: 'other', claimIds: [] })).toEqual({ claims: 0, payslip: false, unclaimed: false })
  })

  it('adds them up as it goes', () => {
    let t = tally(none, 'read', false, sortedAs({ kind: 'receipt', claimIds: ['a', 'b'] }))
    t = tally(t, 'read', false, sortedAs({ kind: 'receipt', claimIds: ['c'] }))
    t = tally(t, 'read', true, sortedAs({ kind: 'income', claimIds: [] }))
    t = tally(t, 'read', false, sortedAs({ kind: 'receipt', claimIds: [] }))
    t = tally(t, 'read', false, sortedAs({ kind: 'other', claimIds: [] }))
    t = tally(t, 'locked', false)
    expect(t).toEqual({ ...none, read: 5, locked: 1, moved: 1, claims: 3, payslips: 1, unclaimed: 1 })
  })
})

describe('the one summary after reading documents', () => {
  it('says what they turned out to be, and what still needs the person', () => {
    expect(readSummary({ ...none, read: 6, claims: 3, payslips: 1, locked: 1 }, 'documents'))
      .toBe('6 read: 3 claims to confirm, 1 payslip. 1 needs its password: open it to type it.')
    expect(readSummary({ ...none, read: 4, claims: 1, payslips: 2, unclaimed: 1 }, 'documents'))
      .toBe('4 read: 1 claim to confirm, 2 payslips, 1 receipt with no relief found.')
    expect(readSummary({ ...none, read: 3, unclaimed: 3 }, 'documents')).toBe('3 read: 3 receipts with no relief found.')
  })

  it('is short when there is nothing to add, and says what failed or was left', () => {
    expect(readSummary({ ...none, read: 2 }, 'documents')).toBe('2 read.')
    expect(readSummary({ ...none, failed: 2 }, 'documents')).toBe('None read. 2 could not be read: press the button to try again.')
    expect(readSummary({ ...none, read: 1, claims: 1, left: 4 }, 'documents')).toBe('1 read: 1 claim to confirm. Stopped with 4 left.')
    expect(readSummary({ ...none, read: 2, moved: 1, payslips: 1 }, 'documents')).toBe('2 read: 1 payslip. 1 was for another year and is in its records now.')
  })

  it('leaves the payslip summary as it was', () => {
    expect(readSummary({ ...none, read: 8, locked: 1 })).toBe(readSummary({ ...none, read: 8, locked: 1 }, 'payslips'))
    expect(readSummary({ ...none, read: 8, claims: 2, payslips: 8 })).toBe('8 read.')
  })
})
