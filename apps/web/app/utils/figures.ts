import type { Assessment } from '@relio/tax-engine'
import type { YearView } from '~~/server/services/year'
import { countsAsBusiness } from '../../shared/side-work'

export interface FigureRow {
  label: string
  sen: number
  /** You type this into MyTax. The rest are totals it works out. */
  typed: boolean
  strong?: boolean
  indent?: boolean
}
export interface FigureGroup { title: string, rows: FigureRow[] }

const typed = (label: string, sen: number): FigureRow => ({ label, sen, typed: true })
const shown = (label: string, sen: number, strong = false): FigureRow => ({ label, sen, typed: false, strong })
const some = (rows: FigureRow[]): FigureRow[] => rows.filter(r => r.sen > 0)
const total = (list: { sen: number }[]): number => list.reduce((n, s) => n + s.sen, 0)

/**
 * The figures for MyTax: what you type, grouped by its screens, then what it should show at the end.
 * One person's totals are left out when both spouses are on one return, because MyTax shows other ones.
 */
export function figuresToFile({ sources, confirmed: a, pcbSen, instalmentsSen, balance }: Pick<YearView, 'sources' | 'pcbSen' | 'instalmentsSen' | 'balance'> & { confirmed: Assessment }, { together = false } = {}): FigureGroup[] {
  const businesses = sources.filter(countsAsBusiness)
  const jobs = sources.filter(s => s.kind === 'job')
  const others = sources.filter(s => !businesses.includes(s) && !jobs.includes(s))
  const leftSen = balance?.highSen ?? null

  const groups: FigureGroup[] = [
    ...businesses.map((s) => {
      const sumOf = (kind: 'paid' | 'cost'): number => s.events.filter(e => e.kind === kind).reduce((n, e) => n + e.amountSen, 0)
      const net = s.basis === 'entries' ? s.entriesSen ?? 0 : s.sen
      return {
        title: s.name,
        rows: [
          ...(s.basis === 'entries' ? [typed('Sales', sumOf('paid')), typed('Costs', sumOf('cost'))] : []),
          shown(net < 0 ? 'Net loss' : 'Net profit', Math.abs(net)),
        ],
      }
    }),
    {
      title: 'Income',
      rows: some([
        typed('Business income', total(businesses)),
        typed('Business loss this year', a.lossSen),
        typed('Employment income', total(jobs)),
        ...others.map(s => typed(s.name, s.sen)),
        typed('Monthly tax deductions (PCB)', pcbSen ?? 0),
        typed('Instalments paid (CP500)', instalmentsSen ?? 0),
        typed('Approved donations', a.donations.allowedSen),
      ]),
    },
    {
      title: 'Reliefs',
      rows: a.reliefs.filter(r => r.allowedSen > 0).flatMap((r) => {
        const parts = some(r.children.map(c => ({ ...typed(c.name, c.allowedSen), indent: true })))
        return [parts.length ? shown(r.name, r.allowedSen) : typed(r.name, r.allowedSen), ...parts]
      }),
    },
    { title: 'Rebates', rows: some([typed('Zakat', a.rebates.zakatSen), typed('Departure levy', a.rebates.levySen)]) },
    {
      title: 'MyTax should then show',
      rows: together ? [] : [
        shown('Total income', a.incomeSen - a.lossSen - a.donations.allowedSen),
        shown('Total reliefs', a.reliefSen),
        shown('Chargeable income', a.chargeableSen),
        shown('Tax before rebates', a.bandTaxSen),
        ...some([shown('Rebate for yourself', a.rebates.selfSen), shown('Rebate for your spouse', a.rebates.spouseSen)]),
        shown('Tax for the year', a.taxSen, true),
        ...(leftSen === null ? [] : [shown(leftSen < 0 ? 'Refund' : 'Left to pay', Math.abs(leftSen), true)]),
      ],
    },
  ]
  return groups.filter(g => g.rows.length > 0)
}

/** An amount as a form field takes it: no RM and no commas. */
export const copyText = (sen: number): string => (sen / 100).toFixed(sen % 100 ? 2 : 0)
