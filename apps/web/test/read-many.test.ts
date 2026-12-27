import { describe, expect, it } from 'vitest'
import { GIVE_UP_AFTER, SORT_AT_LEAST, documentsToSort, noneRead, outcomeOf, payslipsToRead, sendsNext, sortedAs, tally, type ReadTally } from '../app/utils/read-many'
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
  const going = { stopped: false, failures: 0 }

  it('sends it while nobody pressed Stop and the service answers', () => {
    expect(sendsNext(going)).toBe(true)
    expect(sendsNext({ ...going, failures: GIVE_UP_AFTER - 1 })).toBe(true)
  })

  it('sends nothing more after Stop, or after failures in a row', () => {
    expect(sendsNext({ ...going, stopped: true })).toBe(false)
    expect(sendsNext({ ...going, failures: GIVE_UP_AFTER })).toBe(false)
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
