export interface PayPeriod<T> { line: T, from: string, to: string | null }

const dayBefore = (date: string): string => new Date(Date.parse(date) - 86_400_000).toISOString().slice(0, 10)

/** When each line of monthly pay applied. The first also covers the days worked before it, as the estimate does. */
export function payPeriods<T extends { from: string }>(lines: T[], startDate: string, endDate: string | null): PayPeriod<T>[] {
  const sorted = [...lines].sort((a, b) => a.from.localeCompare(b.from))
  return sorted.flatMap((line, i) => {
    const next = sorted[i + 1]
    const from = i === 0 || line.from < startDate ? startDate : line.from
    const last = next ? dayBefore(next.from) : null
    const to = last && endDate ? (last < endDate ? last : endDate) : last ?? endDate
    return to !== null && to < from ? [] : [{ line, from, to }]
  })
}

/** Only the pay that applied during one year. */
export const payIn = <T extends { from: string }>(year: number, source: { pay: T[], startDate: string, endDate: string | null }): PayPeriod<T>[] =>
  payPeriods(source.pay, source.startDate, source.endDate).filter(p => p.from <= `${year}-12-31` && (p.to === null || p.to >= `${year}-01-01`))
