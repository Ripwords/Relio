import { describe, expect, it } from 'vitest'
import { confirmStep, copyLine, copyPicks, dateApart, documentProof, duplicateChoice, listBadge, noSuchDocument, openStep, monthLabel, personNotice, receiptsFor, recordLine, recordTitle, spendLine } from '../app/utils/records'
import type { DocumentItem } from '../server/services/documents'
import type { JudgedClaim } from '../server/services/year'
import { copiesOf } from '../shared/duplicates'
import { MIN_BAR, NO_RELIEF, activeTab, besideCopies, byMonth, filterRecords, needsYou, reliefChips, roleOf, tabChips, tabCounts, tabOf, waitsForYou } from '../shared/records'

type Facts = Parameters<typeof roleOf>[0]
const facts = (over: Partial<Facts> = {}): Facts => ({ kind: 'receipt', damaged: false, claims: [], pay: null, issuer: null, ...over })
const lhdn = { key: 'lhdn', name: 'LHDN' }
const suggested = { status: 'suggested' } as const
const confirmed = { status: 'confirmed' } as const

let n = 0
/** A listed document, with the role its facts give it. */
function doc(over: Partial<DocumentItem> = {}): DocumentItem {
  const item = {
    id: String(n++), year: 2026, fileName: 'E-receipt.pdf', mime: 'application/pdf', kind: 'receipt' as const, vendor: null, documentDate: '2026-03-12', totalSen: 16_50, invoiceUrl: null,
    receivedOn: '2026-03-13', binnedAt: null, damaged: false, claims: [], sources: [], supports: [], pay: null, reliefs: [], issuer: null, duplicateOf: [], ...over,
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

  it('is a tax payment when it is from the tax office and nobody called it a receipt, until it is claimed or is income', () => {
    for (const kind of ['other', null] as const) expect(roleOf(facts({ kind, issuer: lhdn }))).toBe('taxPayment')
    // Marked as a receipt, it is one: the person's choice wins, and it waits for a relief like any other.
    expect(roleOf(facts({ kind: 'receipt', issuer: lhdn }))).toBe('unusedReceipt')
    expect(tabOf({ kind: 'receipt', issuer: lhdn, claims: [] })).toBe('receipts')
    expect(needsYou(roleOf(facts({ kind: 'receipt', issuer: lhdn })))).toBe(true)
    expect(roleOf(facts({ issuer: lhdn, claims: [confirmed] }))).toBe('claimed')
    expect(roleOf(facts({ issuer: lhdn, claims: [suggested] }))).toBe('toConfirm')
    expect(roleOf(facts({ kind: 'income', issuer: lhdn }))).toBe('payslip')
    expect(roleOf(facts({ issuer: lhdn, damaged: true }))).toBe('damaged')
    expect(roleOf(facts({ kind: null, issuer: { key: 'telco mobile', name: 'Telco Mobile' } }))).toBe('unsorted')
    expect(needsYou(roleOf(facts({ kind: null, issuer: lhdn })))).toBe(false)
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

  it('files what the tax office sent under Tax payments, and no longer asks for it to be sorted', () => {
    const sent = [doc({ kind: null, issuer: lhdn }), doc({ issuer: lhdn }), doc({ kind: 'other', issuer: lhdn }), doc({ issuer: lhdn, claims: [claim('LIFESTYLE')], reliefs: [lifestyle] }), doc({ kind: 'income', issuer: lhdn })]
    // The second was marked as a receipt, so it is one.
    expect(sent.map(tabOf)).toEqual(['tax', 'receipts', 'tax', 'receipts', 'payslips'])
    expect(tabCounts(sent)).toEqual({ needs: 1, all: 5, receipts: 2, payslips: 1, transfers: 0, tax: 2, other: 0 })
    expect(recordLine(sent[0] ?? doc())).toMatchObject({ title: 'LHDN', badge: null, icon: 'i-lucide-landmark' })
  })

  it('counts a possible duplicate under Needs you, and still under what it is', () => {
    const copies = [doc({ kind: 'tax', duplicateOf: ['x'] }), doc({ claims: [claim('LIFESTYLE')], reliefs: [lifestyle], duplicateOf: ['x'] }), doc({ kind: 'income', pay: slip, duplicateOf: ['x', 'y'] }), doc({ kind: 'other' })]
    expect(copies.map(d => d.role)).toEqual(['taxPayment', 'claimed', 'payslip', 'other'])
    expect(copies.map(waitsForYou)).toEqual([true, true, true, false])
    expect(tabCounts(copies)).toEqual({ needs: 3, all: 4, receipts: 1, payslips: 1, transfers: 0, tax: 1, other: 1 })
    expect(filterRecords(copies, 'needs', null)).toEqual(copies.slice(0, 3))
    expect(filterRecords(copies, 'tax', null)).toEqual(copies.slice(0, 1))
    expect(activeTab(null, tabCounts(copies))).toBe('needs')
  })

  it('counts what is under each chip', () => {
    expect(tabCounts(items)).toEqual({ needs: 4, all: 11, receipts: 4, payslips: 3, transfers: 0, tax: 2, other: 1 })
    expect(tabCounts([])).toEqual({ needs: 0, all: 0, receipts: 0, payslips: 0, transfers: 0, tax: 0, other: 0 })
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

  it('says a document may be kept twice before anything else it asks, but not over a damaged file', () => {
    expect(recordLine(doc({ issuer: telco, duplicateOf: ['x'], claims: [claim('LIFESTYLE')], reliefs: [lifestyle] }))).toMatchObject({ badge: 'Possible duplicate', icon: 'i-lucide-receipt', detail: 'Lifestyle' })
    expect(recordLine(doc({ kind: null, duplicateOf: ['x'] })).badge).toBe('Possible duplicate')
    expect(recordLine(doc({ kind: 'income', pay: slip, duplicateOf: ['x'] })).badge).toBe('Possible duplicate')
    expect(recordLine(doc({ damaged: true, duplicateOf: ['x'] })).badge).toBe('File damaged')
    expect(recordLine(doc({ duplicateOf: ['x'], binnedAt: '2026-03-14T00:00:00.000Z' })).badge).toBeNull()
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

describe('the other copy of a possible duplicate', () => {
  const telco = { key: 'telco mobile', name: 'Telco Mobile Sdn Bhd' }

  it('is named by who it is from, its date and its amount, then by how to tell the two apart', () => {
    expect(copyLine(doc({ issuer: telco, totalSen: 25_00, mime: 'image/jpeg', receivedOn: '2026-03-14' }))).toEqual({ name: 'Telco Mobile Sdn Bhd, 12 Mar 2026, RM 25', how: 'Photo added 14 Mar 2026' })
    expect(copyLine(doc({ kind: null, totalSen: 25_00, documentDate: null }))).toEqual({ name: 'Document to sort, RM 25', how: 'PDF added 13 Mar 2026' })
    // A copy filed under another year than the document it is shown on says so.
    expect(copyLine(doc({ kind: null, totalSen: 25_00, documentDate: null, year: 2025 }), 2026).how).toBe('PDF added 13 Mar 2026, filed under 2025')
    expect(copyLine(doc({ kind: null, totalSen: 25_00, documentDate: null }), 2026).how).toBe('PDF added 13 Mar 2026')
    expect(copyLine(doc({ kind: 'income', issuer: telco, pay: slip, totalSen: null })).name).toBe('Telco Mobile Sdn Bhd, 12 Mar 2026, RM 7,000')
  })

  it('offers to keep the open one, unless the other is the one a confirmed claim uses', () => {
    const used = { claims: [claim('LIFESTYLE')], reliefs: [lifestyle] }
    const waiting = { claims: [claim('MEDICAL_DENTAL', 'suggested')], reliefs: [medical] }
    const [bare, claimed, suggestedOnly] = [doc(), doc(used), doc(waiting)]
    expect(duplicateChoice(doc(), [bare])).toEqual({ action: 'keepThis', bin: [bare] })
    expect(duplicateChoice(doc(used), [suggestedOnly])).toEqual({ action: 'keepThis', bin: [suggestedOnly] })
    expect(duplicateChoice(doc(waiting), [suggestedOnly])).toEqual({ action: 'keepThis', bin: [suggestedOnly] })
    // The claimed copy is never the one offered for the bin.
    expect(duplicateChoice(doc(), [claimed])).toEqual({ action: 'binThis', keep: claimed, bin: [], otherUsedFor: 'Lifestyle' })
    const twice = doc({ claims: [claim('LIFESTYLE'), claim('MEDICAL_DENTAL'), claim('MEDICAL_DENTAL', 'suggested')], reliefs: [lifestyle, medical] })
    expect(duplicateChoice(doc(waiting), [twice])).toMatchObject({ action: 'binThis', otherUsedFor: 'Lifestyle and Medical and dental' })
    // Both claimed: nothing goes to the bin in one tap.
    const other = doc({ claims: [claim('MEDICAL_DENTAL')], reliefs: [medical] })
    expect(duplicateChoice(doc(used), [other])).toEqual({ action: 'none', usedFor: 'Lifestyle', claimed: [{ copy: other, usedFor: 'Medical and dental' }] })
  })

  it('settles three or more copies in one choice, and never offers a claimed copy for the bin', () => {
    const used = { claims: [claim('LIFESTYLE')], reliefs: [lifestyle] }
    const [a, b, c] = [doc(), doc({ claims: [claim('MEDICAL_DENTAL', 'suggested')], reliefs: [medical] }), doc()]
    const [claimed, alsoClaimed] = [doc(used), doc({ claims: [claim('MEDICAL_DENTAL')], reliefs: [medical] })]
    // Nothing else is claimed: every other copy goes, whether the open one is claimed or not.
    expect(duplicateChoice(doc(), [a, b, c])).toEqual({ action: 'keepThis', bin: [a, b, c] })
    expect(duplicateChoice(doc(used), [a, b, c])).toEqual({ action: 'keepThis', bin: [a, b, c] })
    // One other copy is claimed: it is kept, and the unclaimed ones go with the open one.
    expect(duplicateChoice(doc(), [a, claimed, c])).toEqual({ action: 'binThis', keep: claimed, bin: [a, c], otherUsedFor: 'Lifestyle' })
    // Two or more are claimed, the open one or not: no one press.
    expect(duplicateChoice(doc(), [claimed, a, alsoClaimed])).toEqual({ action: 'none', usedFor: '', claimed: [{ copy: claimed, usedFor: 'Lifestyle' }, { copy: alsoClaimed, usedFor: 'Medical and dental' }] })
    expect(duplicateChoice(doc(used), [a, alsoClaimed, c])).toEqual({ action: 'none', usedFor: 'Lifestyle', claimed: [{ copy: alsoClaimed, usedFor: 'Medical and dental' }] })
  })

  it('ticks for the bin only the copies dated the same as the one kept, and says why the others are left', () => {
    const kept = doc({ issuer: telco, documentDate: '2026-10-01' })
    const [same, undated, later, lastYear, elsewhere] = [
      doc({ issuer: telco, documentDate: '2026-10-01' }), doc({ issuer: null, documentDate: null }), doc({ issuer: telco, documentDate: '2026-10-04' }),
      doc({ issuer: telco, documentDate: '2025-12-30' }), doc({ issuer: { key: 'klinik seri', name: 'Klinik Seri' }, documentDate: '2026-10-01' }),
    ]
    expect(copyPicks(kept, [same, undated, later, lastYear, elsewhere])).toEqual([
      { copy: same, ticked: true, why: null }, { copy: undated, ticked: true, why: null },
      { copy: later, ticked: false, why: 'dated 4 Oct, may be a separate bill' },
      { copy: lastYear, ticked: false, why: 'dated 30 Dec 2025, may be a separate bill' },
      { copy: elsewhere, ticked: false, why: 'from Klinik Seri, may be a separate bill' },
    ])
    expect(copyPicks(doc({ documentDate: null }), [later]).map(p => p.ticked)).toEqual([true])
    expect(copyPicks(doc({ kind: 'income', documentDate: '2026-10-01' }), [later], 'payslip')[0]?.why).toBe('dated 4 Oct, may be a separate payslip')
    expect(copyPicks(kept, [])).toEqual([])
    // A bill paid every day: nothing is ticked on any of them, so nothing goes to the bin without being chosen.
    const daily = Array.from({ length: 30 }, (_, i) => doc({ issuer: telco, totalSen: 5_00, documentDate: `2026-04-${String(i + 1).padStart(2, '0')}` }))
    for (const one of daily) expect(copyPicks(one, daily.filter(other => other !== one)).filter(p => p.ticked)).toEqual([])
    // Five copies of one bill, all dated the same: all ticked, so one press still settles it.
    expect(copyPicks(kept, [same, same, same, same]).every(p => p.ticked)).toBe(true)
  })

  it('says both dates when the only other copy is dated another day', () => {
    const open = doc({ documentDate: '2026-10-01' })
    expect(dateApart(open, doc({ documentDate: '2026-10-04' }))).toBe('dated 4 Oct; this one is dated 1 Oct')
    expect(dateApart(doc({ documentDate: '2026-01-01' }), doc({ documentDate: '2025-12-31' }))).toBe('dated 31 Dec 2025; this one is dated 1 Jan 2026')
    expect(dateApart(open, doc({ documentDate: '2026-10-01' }))).toBeNull()
    expect(dateApart(open, doc({ documentDate: null }))).toBeNull()
  })
})

describe('spending on receipts by month', () => {
  const used = { claims: [claim('LIFESTYLE')], reliefs: [lifestyle] }
  const year = [
    doc({ documentDate: '2026-01-05', totalSen: 120_00 }), doc({ documentDate: '2026-03-02', totalSen: 4000_00, ...used }), doc({ documentDate: '2026-03-30', totalSen: 245_00, claims: [claim('MEDICAL_DENTAL', 'suggested')], reliefs: [medical] }),
    doc({ documentDate: '2026-12-31', totalSen: 55_50, ...used }),
    // Not spending: pay, tax paid, something else kept, something nobody sorted, a damaged file.
    doc({ documentDate: '2026-03-25', kind: 'income', pay: slip, totalSen: 5870_85 }), doc({ documentDate: '2026-05-10', kind: 'tax', totalSen: 317_50 }),
    doc({ documentDate: '2026-05-11', kind: 'other', totalSen: 90_00 }), doc({ documentDate: '2026-05-12', kind: null, totalSen: 90_00 }), doc({ documentDate: '2026-05-13', damaged: true, totalSen: 90_00 }),
  ]
  const spent = (items: DocumentItem[], relief: string | null = null) => byMonth(items, 2026, relief).map(m => m.sen)

  it('always has the twelve months, empty for a year with nothing in it', () => {
    const empty = byMonth([], 2026, null)
    expect(empty.map(m => m.month)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12])
    expect(empty.every(m => m.sen === 0 && m.receipts === 0 && m.height === 0)).toBe(true)
  })

  it('adds up receipts in the month they are dated, and nothing that is not a receipt', () => {
    expect(spent(year)).toEqual([120_00, 0, 4245_00, 0, 0, 0, 0, 0, 0, 0, 0, 55_50])
    expect(byMonth(year, 2026, null).map(m => m.receipts)).toEqual([1, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0, 1])
    // May has documents but no receipts: an empty bar.
    expect(byMonth(year, 2026, null)[4]).toEqual({ month: 5, sen: 0, receipts: 0, height: 0 })
  })

  it('leaves out a receipt with no date on it, or one dated in another year', () => {
    expect(spent([doc({ documentDate: null, receivedOn: '2026-04-02', totalSen: 80_00 }), doc({ documentDate: '2025-12-30', totalSen: 80_00 }), doc({ documentDate: '2026-04-09', totalSen: 10_00 })]))
      .toEqual([0, 0, 0, 10_00, 0, 0, 0, 0, 0, 0, 0, 0])
  })

  it('counts a receipt with no total, without adding anything for it', () => {
    expect(byMonth([doc({ documentDate: '2026-02-01', totalSen: null })], 2026, null)[1]).toEqual({ month: 2, sen: 0, receipts: 1, height: 0 })
  })

  it('keeps a small month visible beside one very large one, and the largest full height', () => {
    const heights = byMonth(year, 2026, null).map(m => m.height)
    expect(heights[2]).toBe(100)
    // RM 55.50 beside RM 4,245 would be 1% tall.
    expect(heights[11]).toBe(MIN_BAR)
    expect(heights[0]).toBe(MIN_BAR)
    expect(heights[1]).toBe(0)
    const even = byMonth([doc({ documentDate: '2026-01-05', totalSen: 100_00 }), doc({ documentDate: '2026-02-05', totalSen: 50_00 })], 2026, null).map(m => m.height)
    expect(even.slice(0, 2)).toEqual([100, 50])
  })

  it('narrows to the chosen relief, or to the receipts no relief uses', () => {
    expect(spent(year, 'LIFESTYLE')).toEqual([0, 0, 4000_00, 0, 0, 0, 0, 0, 0, 0, 0, 55_50])
    expect(spent(year, 'MEDICAL_DENTAL')).toEqual([0, 0, 245_00, 0, 0, 0, 0, 0, 0, 0, 0, 0])
    expect(spent(year, NO_RELIEF)).toEqual([120_00, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0])
    expect(byMonth(year, 2026, 'MEDICAL_DENTAL')[2]?.height).toBe(100)
  })

  it('says what was spent and when most of it was, in words', () => {
    expect(spendLine(byMonth(year, 2026, null), 2026, null)).toBe('RM 4,420.50 on receipts in 2026, most in March')
    expect(spendLine(byMonth(year, 2026, 'LIFESTYLE'), 2026, 'Lifestyle')).toBe('RM 4,055.50 on Lifestyle receipts in 2026, most in March')
    expect(spendLine(byMonth(year, 2026, 'MEDICAL_DENTAL'), 2026, 'Medical and dental')).toBe('RM 245 on Medical and dental receipts in 2026, all in March')
    expect(spendLine(byMonth([doc({ totalSen: null }), doc({ totalSen: null })], 2026, null), 2026, null)).toBe('2 receipts in 2026, none with a total yet')
  })

  it('names each bar for someone who cannot see it', () => {
    const months = byMonth(year, 2026, null)
    expect(monthLabel(months[2]!)).toBe('March: RM 4,245 on 2 receipts')
    expect(monthLabel(months[0]!)).toBe('January: RM 120 on 1 receipt')
    expect(monthLabel(months[4]!)).toBe('May: no receipts')
  })
})

describe('what the open document proves', () => {
  const first: JudgedClaim = {
    ...claim(lifestyle.code), name: lifestyle.name, amountSen: 25_00, claimant: 'self', childId: null, note: null,
    documentIds: ['receipt'], documentDate: null, vendors: [], expects: [], unmet: null, keptTwice: null,
  }
  const second = { ...first, ...claim(medical.code), name: medical.name, amountSen: 42_50 }
  const waiting = { ...first, ...suggested }
  const source = { id: 'job', name: 'Contoso' }
  const room = (code: string, leftSen: number) => ({ code, status: 'eligible' as const, capSen: 2500_00, leftSen, children: [] })
  const year = (claims: JudgedClaim[] = []) => ({
    year: 2026, off: [] as string[], claims, sources: [source],
    confirmed: { claims: claims.filter(c => c.status === 'confirmed').map(c => ({ id: c.id, status: 'counted' as const, missing: [] })), reliefs: [room(lifestyle.code, 100_00)] },
  })

  it('offers a first claim alone for an unused receipt', () => {
    expect(documentProof(doc(), 'receipt', year())).toEqual({
      relief: { first: true, another: false, more: false, lead: 'claim', confirmed: [], waiting: [], choices: [] }, income: null,
    })
  })

  it('offers proof for an existing claim under More, even before the first claim', () => {
    expect(documentProof(doc(), 'receipt', year([first])).relief).toMatchObject({ first: true, another: false, more: true, choices: [first] })
  })

  it('opens the counted claim and only offers other claims as choices', () => {
    expect(documentProof(doc({ claims: [first] }), 'receipt', year([first, second])).relief).toMatchObject({
      confirmed: [{ claim: first, label: 'Counts under Lifestyle', amount: 'RM 25', counts: true, why: null }], first: false, another: true, more: true, lead: null, choices: [second],
    })
  })

  it('shows both claim amounts separately and keeps More for another relief alone', () => {
    expect(documentProof(doc({ claims: [first, second] }), 'receipt', year([first, second])).relief).toMatchObject({
      confirmed: [{ claim: first, label: 'Counts under Lifestyle', amount: 'RM 25' }, { claim: second, label: 'Counts under Medical and dental', amount: 'RM 42.50' }],
      another: true, more: true, choices: [],
    })
  })

  it('leads with suggestions instead of offering a second copy of the first claim', () => {
    expect(documentProof(doc({ claims: [waiting] }), 'receipt', year([waiting])).relief).toMatchObject({
      confirmed: [], waiting: [{ claim: waiting }], first: false, another: true, more: true, lead: 'confirm', choices: [],
    })
  })

  it('keeps a suggestion alongside a counted claim without offering either as a choice', () => {
    expect(documentProof(doc({ claims: [waiting, second] }), 'receipt', year([waiting, second])).relief).toMatchObject({
      confirmed: [{ claim: second }], waiting: [{ claim: waiting }], first: false, another: true, choices: [],
    })
  })

  it('keeps a suggestion from another year distinct from an unused receipt', () => {
    const item = doc({ claims: [waiting], reliefs: [lifestyle] })
    expect(documentProof(item, 'receipt', year()).relief?.waiting).toMatchObject([{ name: 'Lifestyle', claim: undefined }])
  })

  it.each([
    ['ineligible', 'Counts only if it is for your child'], ['needsInfo', 'Needs an answer before it counts'], ['notInThisYear', 'No such relief in 2026'],
  ] as const)('does not call a confirmed but %s claim counted, and says why', (status, why) => {
    const refused = { ...first, unmet: status === 'ineligible' ? 'it is for your child' : null }
    const view = { ...year([refused, second]), confirmed: { claims: [{ id: first.id, status, missing: [] }], reliefs: [] } }
    expect(documentProof(doc({ claims: [first] }), 'receipt', view).relief?.confirmed[0]).toMatchObject({ label: 'Not counted · Lifestyle', amount: 'RM 25', counts: false, why })
  })

  it('does not call a claim counted once its relief is switched off', () => {
    const view = { ...year([first]), off: [lifestyle.code] }
    expect(documentProof(doc({ claims: [first] }), 'receipt', view).relief?.confirmed[0]).toMatchObject({ label: 'Not counted · Lifestyle', counts: false, why: 'You switched this relief off' })
  })

  it('says when the relief a counted claim is under has nothing left', () => {
    const view = { ...year([first]), confirmed: { ...year([first]).confirmed, reliefs: [room(lifestyle.code, 0)] } }
    expect(documentProof(doc({ claims: [first] }), 'receipt', view).relief?.confirmed[0]).toMatchObject({ label: 'Counts under Lifestyle', counts: true, why: 'This relief is at its limit' })
  })

  it('makes confirming the thing to do only while a suggestion waits', () => {
    expect(documentProof(doc({ claims: [waiting, second] }), 'receipt', year([waiting, second])).relief?.lead).toBe('confirm')
    expect(documentProof(doc(), 'other', year([first])).relief?.lead).toBeNull()
  })

  it('keeps the relief name without guessing the result for a claim filed in another year', () => {
    const item = doc({ claims: [first], reliefs: [lifestyle] })
    expect(documentProof(item, 'receipt', year()).relief?.confirmed).toMatchObject([{ label: 'Proof for Lifestyle', amount: null, counts: null, why: null }])
  })

  it('shows income and the income picker only when available', () => {
    expect(documentProof(doc({ sources: [source] }), 'income', year([first]))).toEqual({
      relief: null, income: { sources: [source], supports: [], choices: [], figures: [], moves: false },
    })
  })

  it('keeps the income section for a pay document with no income to choose, so it can say what to do', () => {
    expect(documentProof(doc(), 'income', { ...year(), sources: [] })).toEqual({ relief: null, income: { sources: [], supports: [], choices: [], figures: [], moves: false } })
    expect(documentProof(doc(), 'receipt', { ...year(), sources: [] }).income).toBeNull()
  })

  it('does not offer again the income a pay document is already proof for', () => {
    const other = { id: 'side', name: 'Freelance design' }
    expect(documentProof(doc({ sources: [source] }), 'income', { ...year(), sources: [source, other] }).income).toEqual({ sources: [source], supports: [], choices: [other], figures: [], moves: false })
  })

  it('offers the payments of exactly its amount, and moves a payslip instead of adding a second income', () => {
    const event = { id: 'e1', kind: 'paid' as const, date: '2026-11-09', amountSen: 16_50, label: 'Invoice 000004', documentId: null }
    const off = { ...event, id: 'e2', amountSen: 16_51 }
    const fromNotice = { ...event, id: 'e3', documentId: 'notice' }
    const view = { ...year(), sources: [{ ...source, events: [event, off, fromNotice] }] }
    expect(documentProof(doc({ kind: 'other' }), 'other', view).income).toMatchObject({ figures: [{ sourceId: source.id, sourceName: source.name, event }], moves: false })
    // One it is already proof for is not offered again.
    const mine = { sourceId: source.id, sourceName: source.name, event, auto: false, added: false }
    expect(documentProof(doc({ kind: 'other', supports: [mine] }), 'other', view).income).toMatchObject({ supports: [mine], figures: [] })
    const pay = { form: 'payslip' as const, period: '2026-03', year: 2026, employer: null, grossSen: null, pcbSen: null, epfSen: null, socsoSen: null, basicSen: null, employerTaxNo: null, employerEpfNo: null, detailsRead: true, typed: false }
    expect(documentProof(doc({ kind: 'income', pay, sources: [source] }), 'income', view).income).toMatchObject({ moves: true, figures: [] })
  })

  it('lists the claims that have no document yet first, since they are the ones that need proof', () => {
    const bare = { ...second, id: 'bare', documentIds: [] }
    expect(documentProof(doc(), 'receipt', year([first, bare])).relief?.choices).toEqual([bare, first])
  })

  it('never offers claims or income for a tax payment', () => {
    expect(documentProof(doc(), 'tax', year([first]))).toEqual({ relief: null, income: null })
  })

  it('uses the edited kind for actions without losing what the file already proves', () => {
    const item = doc({ claims: [first], sources: [source] })
    expect(documentProof(item, 'other', year([first]))).toMatchObject({
      relief: { confirmed: [{ claim: first }], first: false, another: false, more: false }, income: { sources: [source], choices: [] },
    })
    expect(documentProof(doc(), undefined, year([first])).relief).toMatchObject({ first: false, another: false, more: true, choices: [first] })
  })
})

describe('the documents a claim without its receipt can take', () => {
  it('offers what could be a receipt, unused ones first, and never one already on the claim', () => {
    const mine = claim('LIFESTYLE')
    const [attached, used, payslip, tax, damaged, unused, binned, unsorted] = [
      doc({ claims: [mine] }), doc({ claims: [claim('MEDICAL_DENTAL')] }), doc({ kind: 'income', pay: slip }), doc({ kind: 'tax' }),
      doc({ damaged: true }), doc(), doc({ binnedAt: '2026-04-01' }), doc({ kind: null }),
    ]
    expect(receiptsFor(mine.id, [attached, used, payslip, tax, damaged, unused, binned, unsorted]).map(d => d.id)).toEqual([unused.id, unsorted.id, used.id])
    expect(receiptsFor(mine.id, [])).toEqual([])
  })
})

describe('pressing Confirm on a suggested claim', () => {
  const claim = (over: Partial<Parameters<typeof confirmStep>[0]> = {}) => ({ keptTwice: null, claimant: 'self' as const, childId: null, ...over })

  it('confirms in one press when nothing is in doubt', () => {
    expect(confirmStep(claim())).toBe('confirm')
  })

  it('never confirms while its document may be kept twice, wherever it is shown, so both copies are never confirmed', () => {
    expect(confirmStep(claim({ keptTwice: 'd1' }))).toBe('check')
    // That comes before asking who it was for: the copy may be the one that goes to the bin.
    expect(confirmStep(claim({ keptTwice: 'd1', claimant: null }))).toBe('check')
  })

  it('asks who it was for when nobody has said', () => {
    expect(confirmStep(claim({ claimant: null }))).toBe('ask')
    expect(confirmStep(claim({ claimant: 'child' }))).toBe('ask')
    expect(confirmStep(claim({ claimant: 'child', childId: 'c1' }))).toBe('confirm')
  })
})

describe('opening a document by its link', () => {
  const now = { personId: 'p1', year: 2026, searching: false, binned: false, seen: false }
  const listed = [{ id: 'd1', year: 2026 }, { id: 'd2', year: 2025 }]
  const at = (id: string, personId: string, year: number, binnedAt: string | null = null) => ({ id, found: { personId, item: { year, binnedAt } } })

  it('does nothing without a link, before the list has loaded, or when the document is listed under the year in view', () => {
    expect(openStep(null, listed, null, now)).toEqual({ do: 'nothing' })
    expect(openStep('d9', null, null, now)).toEqual({ do: 'nothing' })
    expect(openStep('d1', listed, null, now)).toEqual({ do: 'nothing' })
  })

  it('shows the year of a listed document, as a search finds every year, and keeps the search', () => {
    expect(openStep('d2', listed, null, { ...now, searching: true })).toEqual({ do: 'go', personId: 'p1', year: 2025, clearSearch: false, leaveBin: false })
    // The bin lists every year and shows nothing of the year.
    expect(openStep('d2', listed, null, { ...now, binned: true })).toEqual({ do: 'nothing' })
  })

  it('looks up a document that is not listed, and again when what it found is about another one', () => {
    expect(openStep('d9', listed, null, now)).toEqual({ do: 'find' })
    expect(openStep('d9', listed, at('d8', 'p1', 2024), now)).toEqual({ do: 'find' })
  })

  it('goes to the year and the person the document is filed under', () => {
    expect(openStep('d9', listed, at('d9', 'p1', 2024), now)).toEqual({ do: 'go', personId: 'p1', year: 2024, clearSearch: false, leaveBin: false })
    expect(openStep('d9', listed, at('d9', 'p2', 2026), now)).toEqual({ do: 'go', personId: 'p2', year: 2026, clearSearch: false, leaveBin: false })
    // A search that does not find it, or the bin, would keep it out of the list.
    expect(openStep('d9', listed, at('d9', 'p1', 2026), { ...now, searching: true })).toEqual({ do: 'go', personId: 'p1', year: 2026, clearSearch: true, leaveBin: false })
    expect(openStep('d9', listed, at('d9', 'p1', 2026), { ...now, binned: true })).toEqual({ do: 'go', personId: 'p1', year: 2026, clearSearch: false, leaveBin: true })
    // Already there: the list is about to show it, so nothing is changed twice.
    expect(openStep('d9', listed, at('d9', 'p1', 2026), now)).toEqual({ do: 'nothing' })
  })

  it('says so, with what to do, when the document is in the bin or gone', () => {
    expect(openStep('d9', listed, at('d9', 'p2', 2025, '2026-12-01T00:00:00.000Z'), now)).toEqual({ do: 'say', what: 'binned', personId: 'p2' })
    expect(openStep('d9', listed, { id: 'd9', found: null }, now)).toEqual({ do: 'say', what: 'gone' })
    // In that person's bin it is about to be listed.
    expect(openStep('d9', listed, at('d9', 'p1', 2025, '2026-12-01T00:00:00.000Z'), { ...now, binned: true })).toEqual({ do: 'nothing' })
  })

  it('takes an address that names no document as one that is gone, a malformed one too, and anything else as a failure to try again', () => {
    expect([400, 404, 422].map(noSuchDocument)).toEqual([true, true, true])
    expect([401, 403, 500, 503, undefined].map(noSuchDocument)).toEqual([false, false, false, false, false])
  })

  it('says whose records are shown when a link changes the person, and nothing when it does not', () => {
    const people = [{ id: 'p1', name: 'Aina' }, { id: 'p2', name: 'Farid' }]
    const go = { do: 'go', year: 2026, clearSearch: false, leaveBin: false } as const
    expect(personNotice({ ...go, personId: 'p2' }, 'p1', people)).toBe('Showing Farid\u2019s records')
    // Another year of the same person is in plain view on the year selector.
    expect(personNotice({ ...go, personId: 'p1', year: 2024 }, 'p1', people)).toBeNull()
    // Someone who is no longer in the household cannot be shown.
    expect(personNotice({ ...go, personId: 'p3' }, 'p1', people)).toBeNull()
    for (const step of [{ do: 'nothing' }, { do: 'find' }, { do: 'say', what: 'gone' }, { do: 'say', what: 'binned', personId: 'p2' }] as const) expect(personNotice(step, 'p1', people)).toBeNull()
  })

  it('leaves the page alone when a document that was open is no longer listed, such as one just restored from the bin', () => {
    expect(openStep('d9', listed, null, { ...now, seen: true })).toEqual({ do: 'nothing' })
    expect(openStep('d9', listed, at('d9', 'p1', 2024), { ...now, binned: true, seen: true })).toEqual({ do: 'nothing' })
  })
})

describe('copies of one bill in the list', () => {
  const row = (key: string, badge: string | null = 'Possible duplicate') => ({ key, badge })
  const asks = (r: { badge: string | null }): boolean => r.badge === 'Possible duplicate'
  /** What each document's own notice lists. */
  const lists = (...of: [string, ...string[]][]) => new Map(of.map(([id, ...others]) => [id, others]))
  type Bill = Parameters<typeof copiesOf>[0][number]
  const bill = (id: string, documentDate: string, issuer: Bill['issuer'] = { key: 'parking' }): Bill => ({ id, kind: 'receipt', documentDate, totalSen: 5_00, issuer, pay: null })
  /** Every row is listed once, a count is what that row's own notice lists and itself, and a row marked as a copy is one the row with the count names. */
  function check(rows: { key: string, badge: string | null }[], own: ReadonlyMap<string, readonly string[]>): ReturnType<typeof besideCopies<{ key: string, badge: string | null }>> {
    const listed = besideCopies(rows, own, asks)
    expect(listed.map(l => l.row.key).sort()).toEqual(rows.map(r => r.key).sort())
    let head: string | null = null
    for (const { row: { key }, mark } of listed) {
      if (!own.get(key)?.length) expect(mark).toBeNull()
      if (!mark) continue
      if (!mark.follows) head = null
      if (mark.copies !== null) {
        expect(mark.copies).toBe((own.get(key)?.length ?? 0) + 1)
        head = key
      }
      if (mark.copy) expect(own.get(head ?? '')).toContain(key)
      expect(mark.copy && mark.copies !== null).toBe(false)
    }
    return listed
  }

  it('sit together where the first of them is, and only that one is counted', () => {
    const own = lists(['a', 'b', 'c'], ['b', 'a', 'c'], ['c', 'a', 'b'], ['p', 'q'], ['q', 'p'])
    // By date: a, x, p, b, y, c, q.
    const rows = [row('a'), row('x', 'No relief yet'), row('p'), row('b'), row('y', null), row('c'), row('q')]
    const listed = check(rows, own)
    expect(listed.map(l => l.row.key)).toEqual(['a', 'b', 'c', 'x', 'p', 'q', 'y'])
    expect(listed.map(l => l.mark)).toEqual([
      { follows: false, copies: 3, copy: false }, { follows: true, copies: null, copy: true }, { follows: true, copies: null, copy: true }, null,
      { follows: false, copies: 2, copy: false }, { follows: true, copies: null, copy: true }, null,
    ])
  })

  it('count the copies that are not listed, and leave a damaged file its own badge', () => {
    const own = lists(['a', 'b', 'old'], ['b', 'a', 'old'])
    expect(besideCopies([row('b')], own, asks)).toEqual([{ row: row('b'), mark: { follows: false, copies: 3, copy: false } }])
    // The first row is damaged and asks for something else, so the count is on the next one.
    expect(check([row('a', 'File damaged'), row('z', null), row('b')], own).map(l => [l.row.key, l.mark])).toEqual([
      ['a', { follows: false, copies: null, copy: false }], ['b', { follows: true, copies: 3, copy: false }], ['z', null],
    ])
    expect(besideCopies([row('z', null)], new Map(), asks)).toEqual([{ row: row('z', null), mark: null }])
  })

  it('count on each row what its own notice lists: a bill paid every day is never one group of thirty', () => {
    // Photos that name nobody: with the operator named, a bill on four or more dates in a week is a regular bill and none is marked.
    const days = Array.from({ length: 30 }, (_, i) => bill(`day${i + 1}`, `2026-04-${String(i + 1).padStart(2, '0')}`, null))
    const own = copiesOf(days)
    expect(copiesOf(days.map(d => ({ ...d, issuer: { key: 'parking' } }))).size).toBe(0)
    // Newest first, as Records lists them.
    const listed = check([...days].reverse().map(d => row(d.id)), own)
    const counted = listed.filter(l => l.mark?.copies)
    expect(counted.map(l => [l.row.key, l.mark?.copies])).toEqual([['day30', 8], ['day22', 15], ['day14', 15], ['day6', 13]])
    expect(Math.max(...counted.map(l => l.mark?.copies ?? 0))).toBeLessThanOrEqual(15)
    // Under a chip that leaves most of them out, and in another order.
    check(days.filter((_, i) => i % 3 === 0).map(d => row(d.id)), own)
    check([...days.slice(10), ...days.slice(0, 10)].map((d, i) => row(d.id, i % 7 ? 'Possible duplicate' : 'File damaged')), own)
  })

  it('count the same as the notice when a choice or an issuer splits what looks alike', () => {
    // a and c were said to be different, and b is like both.
    const [a, b, c] = [bill('a', '2026-04-01'), bill('b', '2026-04-01'), bill('c', '2026-04-01')]
    const apart = copiesOf([a, b, c], [['a', 'c']])
    expect(check([row('a'), row('b'), row('c')], apart).map(l => [l.row.key, l.mark?.copies ?? null, !!l.mark?.copy])).toEqual([['a', 2, false], ['b', null, true], ['c', 2, false]])
    expect(check([row('b'), row('a'), row('c')], apart).map(l => [l.row.key, l.mark?.copies ?? null, !!l.mark?.copy])).toEqual([['b', 3, false], ['a', null, true], ['c', null, true]])
    // A copy that names nobody, between two issuers.
    const bridge = copiesOf([bill('x', '2026-04-01'), bill('bare', '2026-04-01', null), bill('y', '2026-04-01', { key: 'clinic' })])
    expect(check([row('x'), row('bare'), row('y')], bridge).map(l => [l.row.key, l.mark?.copies ?? null])).toEqual([['x', 2], ['bare', null], ['y', 2]])
    // The 1st, the 4th and the 7th are still one bill on every row.
    const chain = copiesOf([bill('one', '2026-04-01'), bill('four', '2026-04-04'), bill('seven', '2026-04-07')])
    expect(check([row('seven'), row('four'), row('one')], chain).map(l => l.mark?.copies ?? null)).toEqual([3, null, null])
    // A damaged file first: the count goes to the next row, and only its own copies sit under it.
    const far = copiesOf([bill('d1', '2026-04-01'), bill('d4', '2026-04-04'), bill('d7', '2026-04-07'), bill('d10', '2026-04-10')])
    expect(check([row('d4', 'File damaged'), row('d10'), row('d7'), row('d1')], far).map(l => [l.row.key, l.mark])).toEqual([
      ['d4', { follows: false, copies: null, copy: false }], ['d10', { follows: true, copies: 3, copy: false }], ['d7', { follows: true, copies: null, copy: true }],
      ['d1', { follows: false, copies: 3, copy: false }],
    ])
  })

  it('show the badge once for a group, with how many, and mark the rest as copies', () => {
    const line = { badge: 'Possible duplicate', detail: 'bill.pdf' }
    expect(listBadge(line, { follows: false, copies: 4, copy: false }, false)).toEqual({ badge: 'Possible duplicate · 4 copies', detail: 'bill.pdf' })
    expect(listBadge(line, { follows: true, copies: null, copy: true }, false)).toEqual({ badge: null, detail: 'Another copy · bill.pdf' })
    expect(listBadge({ badge: 'Possible duplicate', detail: '' }, { follows: true, copies: null, copy: true }, false)).toEqual({ badge: null, detail: 'Another copy' })
    // Not grouped here, such as in a list that leaves the marks out.
    expect(listBadge(line, null, false)).toEqual(line)
    expect(listBadge({ badge: 'File damaged', detail: '' }, { follows: false, copies: null, copy: false }, false)).toEqual({ badge: 'File damaged', detail: '' })
  })

  it('drop "No relief yet" on the rows the repeat-bill offer covers, and nowhere else', () => {
    const waiting = { badge: 'No relief yet', detail: 'bill.pdf' }
    expect(listBadge(waiting, null, true)).toEqual({ badge: null, detail: 'bill.pdf' })
    expect(listBadge(waiting, null, false)).toEqual(waiting)
    expect(listBadge({ badge: 'Confirm claim', detail: 'Lifestyle' }, null, true).badge).toBe('Confirm claim')
    expect(listBadge({ badge: 'Possible duplicate', detail: '' }, { follows: false, copies: 2, copy: false }, true).badge).toBe('Possible duplicate · 2 copies')
  })
})
