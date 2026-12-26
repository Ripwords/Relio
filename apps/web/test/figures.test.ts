import { describe, expect, it } from 'vitest'
import { copyText, figuresToFile } from '../app/utils/figures'
import type { YearView } from '../server/services/year'

const RM = (n: number): number => n * 100
type Source = YearView['sources'][number]

const source = (over: Partial<Source>): Source => ({
  id: over.name ?? 'x', kind: 'job', name: 'Contoso', startDate: '2026-01-01', endDate: null, isRegular: null, oneOffReason: null,
  sen: 0, basis: 'ea', entriesSen: null, monthlySen: null, pay: [], events: [],
  figures: { totalSen: null, pcbSen: null, epfSen: null, socsoSen: null }, ...over,
})
const event = (kind: 'paid' | 'cost', ringgit: number) => ({ id: `${kind}${ringgit}`, kind, date: '2026-03-01', amountSen: RM(ringgit), label: null })
const relief = (name: string, ringgit: number, children: YearView['confirmed']['reliefs'] = []) => ({
  code: name, name, capSen: null, allowedSen: RM(ringgit), claimedSen: RM(ringgit), children,
}) as unknown as YearView['confirmed']['reliefs'][number]

const view = (sources: Source[], confirmed: Partial<YearView['confirmed']> = {}, pcbSen: number | null = null, instalmentsSen: number | null = null) => ({
  sources, pcbSen, instalmentsSen, balance: pcbSen === null && !instalmentsSen ? null : { lowSen: 0, highSen: (confirmed.taxSen ?? RM(8000)) - (pcbSen ?? 0) - (instalmentsSen ?? 0) },
  confirmed: {
    incomeSen: RM(100000), lossSen: 0, donations: { claimedSen: 0, allowedSen: 0 }, reliefSen: RM(9000), chargeableSen: RM(91000), bandTaxSen: RM(8000),
    rebates: { selfSen: 0, spouseSen: 0, zakatSen: 0, levySen: 0 }, taxSen: RM(8000), reliefs: [relief('Yourself', 9000)], claims: [], ...confirmed,
  },
})
const lines = (v: ReturnType<typeof view>) => figuresToFile(v).map(g => [g.title, ...g.rows.map(r => `${r.typed ? '' : '= '}${r.label} ${r.sen / 100}`)])

describe('figures to file', () => {
  it('leaves out one person’s totals when the return is a joint one', () => {
    const titles = figuresToFile(view([source({ sen: RM(100000) })]), { together: true }).map(g => g.title)
    expect(titles).toEqual(['Income', 'Reliefs'])
  })

  it('puts what you type first, then what MyTax should show', () => {
    expect(lines(view([source({ sen: RM(100000) })], { donations: { claimedSen: RM(500), allowedSen: RM(500) } }, RM(7000)))).toEqual([
      ['Income', 'Employment income 100000', 'Monthly tax deductions (PCB) 7000', 'Approved donations 500'],
      ['Reliefs', 'Yourself 9000'],
      ['MyTax should then show', '= Total income 99500', '= Total reliefs 9000', '= Chargeable income 91000', '= Tax before rebates 8000', '= Tax for the year 8000', '= Left to pay 1000'],
    ])
  })
  it('lists instalments and takes them off what is left', () => {
    const groups = lines(view([source({ kind: 'side', name: 'Rent', sen: RM(100000) })], {}, null, RM(3000)))
    expect(groups[0]).toEqual(['Income', 'Rent 100000', 'Instalments paid (CP500) 3000'])
    expect(groups.at(-1)?.at(-1)).toBe('= Left to pay 5000')
  })
  it('gives each business its sales and costs', () => {
    const shop = source({ kind: 'side', name: 'Shop', isRegular: true, basis: 'entries', entriesSen: RM(3000), sen: RM(3000), events: [event('paid', 5000), event('cost', 2000)] })
    const typed = source({ kind: 'side', name: 'Tuition', isRegular: true, basis: 'entered', sen: RM(4000) })
    expect(lines(view([shop, typed])).slice(0, 3)).toEqual([
      ['Shop', 'Sales 5000', 'Costs 2000', '= Net profit 3000'], ['Tuition', '= Net profit 4000'], ['Income', 'Business income 7000'],
    ])
  })
  it('shows a loss as an amount to type, not a negative one', () => {
    const shop = source({ kind: 'side', name: 'Shop', isRegular: true, basis: 'entries', entriesSen: RM(-1000), sen: 0, events: [event('cost', 1000)] })
    const groups = lines(view([shop, source({ sen: RM(100000) })], { lossSen: RM(1000) }))
    expect(groups[0]).toEqual(['Shop', 'Sales 0', 'Costs 1000', '= Net loss 1000'])
    expect(groups[1]).toEqual(['Income', 'Business loss this year 1000', 'Employment income 100000'])
    expect(groups.at(-1)?.[1]).toBe('= Total income 99000')
  })
  it('lists other income one by one, and types the parts of a relief, not its total', () => {
    const groups = lines(view([source({ kind: 'other', name: 'Rent', sen: RM(900) }), source({ kind: 'side', name: 'Wedding', isRegular: false, sen: RM(300) })], {
      reliefs: [relief('EPF and life', 5000, [relief('EPF', 4000), relief('Life', 1000), relief('None', 0)])],
    }))
    expect(groups.slice(0, 2)).toEqual([['Income', 'Rent 900', 'Wedding 300'], ['Reliefs', '= EPF and life 5000', 'EPF 4000', 'Life 1000']])
  })
  it('asks for zakat and the levy, and only shows rebates MyTax adds itself', () => {
    const groups = lines(view([source({ sen: RM(100000) })], { rebates: { selfSen: RM(400), spouseSen: 0, zakatSen: RM(50), levySen: RM(8) }, taxSen: RM(7542) }, RM(8000)))
    expect(groups[2]).toEqual(['Rebates', 'Zakat 50', 'Departure levy 8'])
    expect(groups[3]).toContain('= Rebate for yourself 400')
    expect(groups[3]?.at(-1)).toBe('= Refund 458')
  })
})

describe('copied amounts', () => {
  it('are plain numbers a form accepts', () => {
    expect([RM(84000), 123450, 5].map(copyText)).toEqual(['84000', '1234.50', '0.05'])
  })
})
