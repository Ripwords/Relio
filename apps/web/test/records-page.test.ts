import { describe, expect, it } from 'vitest'
import { recordLine, recordTitle } from '../app/utils/records'
import type { DocumentItem } from '../server/services/documents'
import { NO_RELIEF, activeTab, filterRecords, needsYou, reliefChips, roleOf, tabChips, tabCounts, tabOf } from '../shared/records'

type Facts = Parameters<typeof roleOf>[0]
const facts = (over: Partial<Facts> = {}): Facts => ({ kind: 'receipt', damaged: false, claims: [], pay: null, ...over })
const suggested = { status: 'suggested' } as const
const confirmed = { status: 'confirmed' } as const

let n = 0
/** A listed document, with the role its facts give it. */
function doc(over: Partial<DocumentItem> = {}): DocumentItem {
  const item = {
    id: String(n++), year: 2026, fileName: 'E-receipt.pdf', mime: 'application/pdf', kind: 'receipt' as const, vendor: null, documentDate: '2026-03-12', totalSen: 16_50, invoiceUrl: null,
    receivedOn: '2026-03-13', binnedAt: null, damaged: false, claims: [], sources: [], pay: null, reliefs: [], issuer: null, ...over,
  }
  return { ...item, role: over.role ?? roleOf(item) }
}
const claim = (code: string, status: 'suggested' | 'confirmed' = 'confirmed') => ({ id: `c${n++}`, code, status })
const lifestyle = { code: 'LIFESTYLE', name: 'Lifestyle' }
const medical = { code: 'MEDICAL_DENTAL', name: 'Medical and dental' }
const slip = { form: 'payslip' as const, period: '2026-03', year: 2026, employer: 'Contoso Sdn Bhd', grossSen: 7000_00, pcbSen: 317_50, epfSen: 770_00, socsoSen: null }

describe('what a document is', () => {
  it('follows what it is for, then what the person said it is', () => {
    expect([
      roleOf(facts({ kind: 'income', pay: { form: 'payslip' } })), roleOf(facts({ kind: 'income' })), roleOf(facts({ kind: 'income', pay: { form: 'other' } })),
      roleOf(facts({ kind: 'income', pay: { form: 'EA' } })), roleOf(facts({ kind: 'tax' })),
      roleOf(facts({ claims: [confirmed] })), roleOf(facts({ claims: [confirmed, suggested] })), roleOf(facts()),
      roleOf(facts({ kind: 'other' })), roleOf(facts({ kind: null })),
    ]).toEqual(['payslip', 'payslip', 'payslip', 'ea', 'taxPayment', 'claimed', 'toConfirm', 'unusedReceipt', 'other', 'unsorted'])
  })

  it('is damaged before anything else, and a claim on it outranks a kind that no longer fits', () => {
    expect(roleOf(facts({ kind: 'income', damaged: true, pay: { form: 'EA' } }))).toBe('damaged')
    expect(roleOf(facts({ kind: 'other', claims: [confirmed] }))).toBe('claimed')
    expect(roleOf(facts({ kind: null, claims: [suggested] }))).toBe('toConfirm')
  })

  it('never calls a tax payment or pay unused, whatever is attached', () => {
    expect(roleOf(facts({ kind: 'tax', claims: [suggested] }))).toBe('taxPayment')
    expect(roleOf(facts({ kind: 'income', claims: [suggested] }))).toBe('payslip')
    for (const kind of ['tax', 'income', 'other'] as const) expect(needsYou(roleOf(facts({ kind })))).toBe(false)
  })

  it('needs the person when it is unsorted, unused, waiting to be confirmed, or damaged', () => {
    const roles = ['payslip', 'ea', 'taxPayment', 'claimed', 'toConfirm', 'unusedReceipt', 'other', 'unsorted', 'damaged'] as const
    expect(roles.filter(needsYou)).toEqual(['toConfirm', 'unusedReceipt', 'unsorted', 'damaged'])
  })
})

describe('the chips on Records', () => {
  const items = [
    doc({ kind: null }), doc(), doc({ claims: [claim('LIFESTYLE', 'suggested')], reliefs: [lifestyle] }),
    doc({ claims: [claim('LIFESTYLE')], reliefs: [lifestyle] }), doc({ claims: [claim('LIFESTYLE'), claim('MEDICAL_DENTAL')], reliefs: [lifestyle, medical] }),
    doc({ kind: 'income', pay: slip }), doc({ kind: 'income', pay: { ...slip, form: 'EA', period: null } }), doc({ kind: 'income', damaged: true }),
    doc({ kind: 'tax' }), doc({ kind: 'tax' }), doc({ kind: 'other' }),
  ]

  it('puts each document under one kind, damaged or not, and the unsorted under none', () => {
    expect(items.map(tabOf)).toEqual([null, 'receipts', 'receipts', 'receipts', 'receipts', 'payslips', 'payslips', 'payslips', 'tax', 'tax', 'other'])
  })

  it('counts what is under each chip', () => {
    expect(tabCounts(items)).toEqual({ needs: 4, all: 11, receipts: 4, payslips: 3, tax: 2, other: 1 })
    expect(tabCounts([])).toEqual({ needs: 0, all: 0, receipts: 0, payslips: 0, tax: 0, other: 0 })
  })

  it('leads with Needs you, and leaves out a chip with nothing under it, except All and the one chosen', () => {
    expect(tabChips(tabCounts(items), 'needs').map(c => [c.label, c.count])).toEqual([['Needs you', 4], ['All', 11], ['Receipts', 4], ['Payslips', 3], ['Tax payments', 2], ['Other', 1]])
    const settled = tabCounts([doc({ kind: 'tax' })])
    expect(tabChips(settled, 'all').map(c => c.value)).toEqual(['all', 'tax'])
    expect(tabChips(settled, 'payslips').map(c => c.value)).toEqual(['all', 'payslips', 'tax'])
    expect(tabChips(tabCounts([]), 'all').map(c => c.value)).toEqual(['all'])
  })

  it('opens on Needs you only when something does, and keeps the chip the person chose', () => {
    expect(activeTab(null, tabCounts(items))).toBe('needs')
    expect(activeTab(null, tabCounts([doc({ kind: 'tax' })]))).toBe('all')
    expect(activeTab('tax', tabCounts(items))).toBe('tax')
    expect(activeTab('payslips', tabCounts([]))).toBe('payslips')
  })

  it('shows what is under the chosen chip, in the order given', () => {
    const ids = (tab: Parameters<typeof filterRecords>[1], relief: string | null = null) => filterRecords(items, tab, relief).map(d => items.indexOf(d))
    expect(ids('all')).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10])
    expect(ids('needs')).toEqual([0, 1, 2, 7])
    expect(ids('receipts')).toEqual([1, 2, 3, 4])
    expect(ids('payslips')).toEqual([5, 6, 7])
    expect(ids('tax')).toEqual([8, 9])
    expect(ids('other')).toEqual([10])
    expect(ids('receipts', 'LIFESTYLE')).toEqual([2, 3, 4])
    expect(ids('receipts', 'MEDICAL_DENTAL')).toEqual([4])
    expect(ids('receipts', NO_RELIEF)).toEqual([1])
    // A relief narrows receipts only.
    expect(ids('tax', 'LIFESTYLE')).toEqual([8, 9])
  })

  it('offers one chip for each relief among the receipts, the fullest first, then the ones with no relief', () => {
    expect(reliefChips(items)).toEqual([
      { value: 'LIFESTYLE', label: 'Lifestyle', count: 3 }, { value: 'MEDICAL_DENTAL', label: 'Medical and dental', count: 1 }, { value: NO_RELIEF, label: 'No relief yet', count: 1 },
    ])
    expect(reliefChips([doc(), doc({ kind: 'tax' })])).toEqual([])
    expect(reliefChips([doc({ claims: [claim('LIFESTYLE')], reliefs: [lifestyle] })])).toEqual([])
  })
})

describe('a row on Records', () => {
  const telco = { key: 'telco mobile', name: 'Telco Mobile Sdn Bhd' }

  it('leads with who it is from, and says what it is used for', () => {
    expect(recordLine(doc({ issuer: telco, claims: [claim('LIFESTYLE')], reliefs: [lifestyle] }))).toEqual({ title: 'Telco Mobile Sdn Bhd', detail: 'Lifestyle', badge: null, icon: 'i-lucide-receipt', amountSen: 16_50 })
    expect(recordLine(doc({ issuer: telco, claims: [claim('LIFESTYLE', 'suggested')], reliefs: [lifestyle] }))).toMatchObject({ detail: 'Lifestyle', badge: 'Confirm claim' })
  })

  it('says what it is when nobody is named, with the file name second', () => {
    expect(recordLine(doc())).toEqual({ title: 'Receipt', detail: 'E-receipt.pdf', badge: 'No relief yet', icon: 'i-lucide-receipt', amountSen: 16_50 })
    expect(recordLine(doc({ kind: null, totalSen: null, fileName: 'IMG_0042.HEIC' }))).toEqual({ title: 'Document to sort', detail: 'IMG_0042.HEIC', badge: 'Sort this', icon: 'i-lucide-file-question-mark', amountSen: null })
    expect(recordLine(doc({ kind: 'tax', totalSen: 317_50 }))).toMatchObject({ title: 'Tax payment', badge: null, icon: 'i-lucide-landmark' })
    expect(recordLine(doc({ kind: 'other' }))).toMatchObject({ title: 'Document', badge: null, icon: 'i-lucide-file' })
  })

  it('never nags about a payslip, a tax payment or something else kept', () => {
    const lhdn = { key: 'lhdn', name: 'LHDN' }
    for (const item of [doc({ kind: 'income', issuer: telco }), doc({ kind: 'tax', issuer: lhdn }), doc({ kind: 'other', issuer: telco }), doc({ issuer: telco, claims: [claim('LIFESTYLE')], reliefs: [lifestyle] })]) {
      expect(recordLine(item)).toMatchObject({ badge: null, detail: item.reliefs[0]?.name ?? '' })
    }
  })

  it('shows the figures of a payslip, with the gross pay as its amount', () => {
    const contoso = { key: 'contoso', name: 'Contoso Sdn Bhd' }
    expect(recordLine(doc({ kind: 'income', issuer: contoso, pay: slip, totalSen: 5870_85, sources: [{ id: 's', name: 'Contoso' }] }))).toEqual({
      title: 'Contoso Sdn Bhd', detail: 'Payslip for March · tax RM\u00A0317.50 · EPF RM\u00A0770 · Contoso', badge: null, icon: 'i-lucide-banknote', amountSen: 7000_00, amountOf: 'gross pay',
    })
    expect(recordLine(doc({ kind: 'income', pay: { ...slip, form: 'EA', period: null, grossSen: null }, totalSen: null }))).toMatchObject({ title: 'EA form', detail: 'EA form for 2026 · tax RM\u00A0317.50 · EPF RM\u00A0770 · E-receipt.pdf', icon: 'i-lucide-file-badge', amountSen: null })
  })

  it('says a file is damaged, and what it was', () => {
    expect(recordLine(doc({ damaged: true, issuer: telco, pay: slip, kind: 'income' }))).toEqual({ title: 'Telco Mobile Sdn Bhd', detail: '', badge: 'File damaged', icon: 'i-lucide-file-warning', amountSen: 7000_00, amountOf: 'gross pay' })
    expect(recordLine(doc({ damaged: true })).title).toBe('Receipt')
  })

  it('asks for nothing in the bin', () => {
    expect(recordLine(doc({ kind: null, binnedAt: '2026-03-14T00:00:00.000Z' }))).toMatchObject({ title: 'Document to sort', badge: null })
  })

  it('names a document where there is no column for its amount', () => {
    expect(recordTitle({ issuer: null, kind: 'receipt', pay: null, totalSen: 16_50 })).toBe('Receipt, RM 16.50')
    expect(recordTitle({ issuer: null, kind: null, pay: null, totalSen: 25_00 })).toBe('Document to sort, RM 25')
    expect(recordTitle({ issuer: null, kind: null, pay: null, totalSen: null })).toBe('Document to sort')
    expect(recordTitle({ issuer: { name: 'Telco Mobile' }, kind: null, pay: null, totalSen: 25_00 })).toBe('Telco Mobile')
  })
})
