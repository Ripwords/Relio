import { describe, expect, it } from 'vitest'
import { GIVE_UP_AFTER, failureOf, outcomeOf, payslipsToRead, readSummary, tally, type ReadTally } from '../app/utils/read-payslips'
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
const figures = { form: 'payslip' as const, period: '2026-03', year: 2026, employer: null, grossSen: 7000_00, pcbSen: 317_50, epfSen: null, socsoSen: null }
const none: ReadTally = { read: 0, empty: 0, locked: 0, failed: 0, moved: 0, left: 0 }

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
    expect(t).toEqual({ read: 2, empty: 1, locked: 1, failed: 1, moved: 1, left: 0 })
    expect(none).toEqual({ read: 0, empty: 0, locked: 0, failed: 0, moved: 0, left: 0 })
  })

  it('gives up after a few failures in a row, not after one', () => {
    expect(GIVE_UP_AFTER).toBe(3)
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
