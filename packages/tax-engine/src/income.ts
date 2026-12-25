export interface Job {
  id: string
  startDate: string
  endDate: string | null
  /** Monthly pay from each date until the next one. */
  rates: { from: string, monthlySen: number }[]
  bonuses: { date: string, amountSen: number }[]
  /** Gross pay on the EA form, by year. */
  eaGrossSen: Record<number, number>
}

export interface JobIncome {
  sen: number
  /** `unknown`: worked that year, but no pay has been entered. */
  basis: 'ea' | 'estimate' | 'unknown'
  active: boolean
}

const DAY = 86_400_000
const dayNumber = (date: string): number => Date.parse(`${date}T00:00:00Z`) / DAY
const pad = (n: number): string => String(n).padStart(2, '0')

export function employmentIncome(job: Job, year: number): JobIncome {
  const ea = job.eaGrossSen[year]
  if (ea !== undefined) return { sen: ea, basis: 'ea', active: true }

  const from = job.startDate > `${year}-01-01` ? job.startDate : `${year}-01-01`
  const to = job.endDate !== null && job.endDate < `${year}-12-31` ? job.endDate : `${year}-12-31`
  const employed = from <= to
  const bonuses = job.bonuses.filter(b => b.date.startsWith(`${year}-`)).reduce((n, b) => n + b.amountSen, 0)
  if (!employed) return { sen: bonuses, basis: 'estimate', active: bonuses > 0 }
  if (job.rates.length === 0) return { sen: bonuses, basis: 'unknown', active: true }

  // The earliest rate also covers any days worked before it was entered.
  const rates = [...job.rates].sort((a, b) => a.from.localeCompare(b.from))
    .map((r, i) => ({ start: i === 0 ? -Infinity : dayNumber(r.from), monthlySen: r.monthlySen }))
  let pay = 0
  for (let month = 1; month <= 12; month++) {
    const first = dayNumber(`${year}-${pad(month)}-01`)
    const days = new Date(Date.UTC(year, month, 0)).getUTCDate()
    const start = Math.max(first, dayNumber(from))
    const end = Math.min(first + days, dayNumber(to) + 1)
    rates.forEach((rate, i) => {
      const worked = Math.min(end, rates[i + 1]?.start ?? Infinity) - Math.max(start, rate.start)
      if (worked > 0) pay += (rate.monthlySen * worked) / days
    })
  }
  return { sen: Math.round(pay) + bonuses, basis: 'estimate', active: true }
}
