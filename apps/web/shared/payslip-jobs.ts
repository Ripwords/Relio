import { issuerKey, issuerNames } from './issuer'

/** A read payslip that no job counts: it is attached to none, and nobody had a job recorded for its month. */
export interface LooseSlip {
  id: string
  /** The month it pays for, as YYYY-MM. */
  period: string
  grossSen: number | null
  employer: string | null
  taxNo: string | null
  epfNo: string | null
}

/** A job the payslips show that is not in the records. Nothing is added until the person accepts it. */
export interface JobOffer {
  /** The employer: its tax number, else its EPF number, else its name, however it is printed. */
  key: string
  name: string
  documentIds: string[]
  /** The first and last month with a payslip, as YYYY-MM. */
  first: string
  last: string
  /** For each year, oldest first: how many payslips, and the pay before anything was taken off. A payslip kept twice is counted once. */
  years: { year: number, slips: number, grossSen: number }[]
}

/**
 * The employers a person's unowned payslips are from, each as one job to add. Payslips that share an employer's tax or EPF number
 * are one employer whatever name is printed. One without a number goes by the name. One with neither says nothing, and is left out.
 */
export function jobOffers(slips: readonly LooseSlip[]): JobOffer[] {
  const numbersOf = (s: LooseSlip): string[] => [...(s.taxNo ? [`tax:${s.taxNo}`] : []), ...(s.epfNo ? [`epf:${s.epfNo}`] : [])]
  /** The group each number leads to. Groups joined by a payslip that carries a number of each point at one head. */
  const head = new Map<string, string>()
  const find = (key: string): string => {
    let at = key
    for (let next = head.get(at); next !== undefined && next !== at; next = head.get(at)) at = next
    return at
  }
  for (const slip of slips) {
    const [first, ...more] = numbersOf(slip)
    if (first === undefined) continue
    if (!head.has(first)) head.set(first, first)
    for (const other of more) {
      // The tax number names the group when there is one, so the key stays the same as more payslips arrive.
      const [a, b] = [find(first), find(head.has(other) ? other : (head.set(other, other), other))]
      if (a !== b) head.set(b > a ? a : b, b > a ? b : a)
    }
  }
  const byName = new Map<string, string>()
  for (const slip of slips) {
    const [first] = numbersOf(slip)
    const name = issuerKey(slip.employer)
    if (first !== undefined && name && !byName.has(name)) byName.set(name, find(first))
  }
  const groups = new Map<string, LooseSlip[]>()
  for (const slip of slips) {
    const [first] = numbersOf(slip)
    const name = issuerKey(slip.employer)
    const key = first !== undefined ? find(first) : name ? byName.get(name) ?? `name:${name}` : null
    if (key) groups.set(key, [...groups.get(key) ?? [], slip])
  }
  return [...groups].map(([key, own]): JobOffer => {
    const periods = [...new Set(own.map(s => s.period))].sort()
    const years = [...Map.groupBy(own, s => Number(s.period.slice(0, 4)))].sort(([a], [b]) => a - b).map(([year, inYear]) => ({
      year, slips: inYear.length,
      // The same pay twice for one month is one payslip kept twice.
      grossSen: [...Map.groupBy(inYear, s => s.period).values()].reduce((n, month) => n + [...new Set(month.map(s => s.grossSen ?? 0))].reduce((a, b) => a + b, 0), 0),
    }))
    const name = [...issuerNames(own.map(s => s.employer)).values()][0] ?? `Employer ${key.replace(/^(tax|epf):/, '')}`
    return { key, name, documentIds: own.map(s => s.id).sort(), first: periods[0] ?? '', last: periods.at(-1) ?? '', years }
  }).sort((a, b) => b.last.localeCompare(a.last) || a.key.localeCompare(b.key))
}
