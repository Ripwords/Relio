import type { SourceInYear } from '../server/services/income'
import type { PayslipMonth } from '../server/services/payslips'
import { payPeriods } from './pay'

export type SlipMonth = Pick<PayslipMonth, 'state' | 'grossSen' | 'basicSen'>

/** A monthly pay that held for two payslip months or more. */
export interface PayLevel {
  /** The first month a payslip shows it, 1 for January. */
  month: number
  /** The last month a payslip shows it. */
  last: number
  /** What a usual month at this level pays before anything is taken off: the middle gross of its months, the lower of two. */
  monthlySen: number
  /** The basic salary of the level, when the payslips print one. */
  basicSen: number | null
  /** The usual months repeat to the sen, so pay recorded for them either is that figure or is not. Pay that moves is compared within `near`. */
  exact: boolean
}

/** Pay in one month over what its level usually pays: a bonus, arrears, a 13th month. */
export interface PayExtra { month: number, amountSen: number }

export interface PayLevels { levels: PayLevel[], extras: PayExtra[] }

/**
 * Two amounts of gross pay are the same pay when they are within 2% of each other, or RM 50 for low pay. Fixed pay repeats to
 * the sen or moves by a small claim or an hour of overtime, and a yearly rise is seldom under 3%, so 2% sits between the two.
 */
const near = (a: number, b: number): boolean => Math.abs(a - b) <= Math.max(Math.min(a, b) * 0.02, 50_00)

/**
 * Extra pay is worth offering from a tenth of the level's usual month, and never under RM 100: overtime and claims paid back move
 * a month by a few percent, a bonus by far more. It must also stand out from how much this job's months move anyway, three times
 * their usual distance from the middle, so that someone paid by commission is not offered a bonus every other month.
 */
const isExtra = (extraSen: number, level: Pick<Run, 'monthlySen' | 'spreadSen'>): boolean =>
  extraSen >= Math.max(level.monthlySen * 0.1, 100_00) && extraSen > 3 * level.spreadSen

/** The middle value, the lower of the two for an even count: extra pay only ever pulls upwards. */
function middle(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.ceil(sorted.length / 2) - 1] ?? 0
}

interface Point { month: number, grossSen: number, basicSen: number | null }
interface Run { points: Point[], monthlySen: number, spreadSen: number }

const runOf = (points: Point[]): Run => {
  const monthlySen = middle(points.map(p => p.grossSen))
  return { points, monthlySen, spreadSen: middle(points.map(p => Math.abs(p.grossSen - monthlySen))) }
}

/**
 * The pay levels a year of one job's payslips shows, and the months that paid more than their level.
 *
 * A month's level is its basic salary, which holds steady while the gross moves with overtime and bonuses. When fewer than half
 * of the payslips print one, the gross is compared throughout instead, within `near`; otherwise a month without one says nothing
 * about the level. A level needs two payslip months in a row, a missing month between them aside: one month that differs and then
 * goes back is a one-off, and a change next to a gap starts at the first month that shows it.
 *
 * A one-off month that paid more is extra pay, the amount over its level's usual gross. One that paid less, such as unpaid leave
 * or the part month a job starts or ends with, is never a pay cut and is left out. The latest month, when it fits no level, could
 * be either a rise or a bonus, so nothing is concluded from it until the next payslip, unless no more are coming (`over`): then
 * what it paid over the level is extra pay in that year whichever it was.
 */
export function payLevels(months: readonly SlipMonth[], over: boolean): PayLevels {
  const known: Point[] = months.flatMap((m, i) => m.state === 'found' && m.grossSen !== null && m.grossSen > 0
    ? [{ month: i + 1, grossSen: m.grossSen, basicSen: m.basicSen !== null && m.basicSen > 0 ? m.basicSen : null }] : [])
  const withBasic = known.filter(p => p.basicSen !== null)
  const byBasic = withBasic.length >= 2 && withBasic.length * 2 >= known.length
  const series = byBasic ? withBasic : known
  const same = (a: Point, b: Point): boolean => byBasic ? a.basicSen === b.basicSen : near(a.grossSen, b.grossSen)
  const fits = (p: Point, run: Point[]): boolean => byBasic ? p.basicSen === run[0]?.basicSen : near(p.grossSen, middle(run.map(r => r.grossSen)))

  const runs: Point[][] = []
  series.forEach((point, i) => {
    const current = runs.at(-1)
    const next = series[i + 1]
    if (current && fits(point, current)) current.push(point)
    // Only a month the next one agrees with starts a level. Anything else is a one-off, and the level before it carries on.
    else if (next && same(point, next)) runs.push([point])
  })
  const found = runs.map(runOf)
  const levels = found.map(({ points, monthlySen, spreadSen }): PayLevel => ({
    month: points[0]?.month ?? 0, last: points.at(-1)?.month ?? 0, monthlySen, basicSen: byBasic ? points[0]?.basicSen ?? null : null, exact: spreadSen === 0,
  }))

  const inRun = new Set(runs.flat().map(p => p.month))
  const latest = known.at(-1)?.month
  const extras = known.flatMap((point): PayExtra[] => {
    if (!inRun.has(point.month) && point.month === latest && !over) return []
    // A month in no level is paid at the level before it, or at the first one when it comes before them all.
    const level = found.findLast(r => (r.points[0]?.month ?? 0) <= point.month) ?? found[0]
    const extraSen = level ? point.grossSen - level.monthlySen : 0
    return level && isExtra(extraSen, level) ? [{ month: point.month, amountSen: extraSen }] : []
  })
  return { levels, extras }
}

type Source = Pick<SourceInYear, 'kind' | 'pay' | 'startDate' | 'endDate' | 'basis' | 'events'>

/** One thing the payslips show, as the Income card lists it. */
export interface PayLine {
  /** Names the line when only some are taken: `pay:7` for the level first seen in July, `bonus:3` for extra pay in March. */
  key: string
  kind: 'pay' | 'bonus'
  month: number
  amountSen: number
  /** The date it is, or would be, recorded at: when the pay starts, or the day of the bonus. */
  date: string
  /** The records say something else, or nothing. False for a line shown only so the list is whole. */
  differs: boolean
  /** The recorded amounts taking this line replaces, so nothing typed is written over unseen. */
  replaces: number[]
}

export interface PayWrites {
  /** The pay lines and bonuses taken away, by ID, because the payslips contradict them. */
  remove: string[]
  add: { kind: 'rate' | 'bonus', date: string, amountSen: number }[]
}

interface Rate { id: string | null, from: string, monthlySen: number }

/**
 * Compares what the payslips show with the pay lines and bonuses recorded, and works out what taking some of it would write.
 * Levels are taken in order over the pay lines as they stand after the one before. A level not taken keeps the pay recorded
 * for its months, even when an earlier level that was taken would otherwise run on into them. The first level reaches back over
 * the part month the job started with.
 */
function compare(year: number, months: readonly SlipMonth[], source: Source, over: boolean, take: ReadonlySet<string> | undefined): { lines: PayLine[], writes: PayWrites } {
  const { levels, extras } = payLevels(months, over)
  const pad = (month: number): string => String(month).padStart(2, '0')
  const firstDay = (month: number): string => `${year}-${pad(month)}-01`
  const lastDay = (month: number): string => {
    const end = new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10)
    return source.endDate !== null && source.endDate < end ? source.endDate : end
  }
  const held = (month: number): boolean => source.startDate <= lastDay(month) && lastDay(month) >= firstDay(month)
  /** The monthly pay in force at the end of a month, or on the job's last day when that comes first. */
  const payAt = (rates: Rate[], month: number): number | undefined => {
    const day = lastDay(month)
    return held(month) ? payPeriods(rates, source.startDate, source.endDate).find(p => p.from <= day && (p.to === null || p.to >= day))?.line.monthlySen : undefined
  }
  const taken = (key: string): boolean => !take || take.has(key)
  const matches = (sen: number | undefined, level: PayLevel): boolean => sen !== undefined && (level.exact ? sen === level.monthlySen : near(sen, level.monthlySen))

  const recorded: Rate[] = source.pay.map(({ id, from, monthlySen }) => ({ id, from, monthlySen }))
  let rates = recorded
  const lines: PayLine[] = []
  /**
   * The month the first level really starts in. A job that began inside the month before paid part of a month there, at the same
   * monthly pay, so the level runs from the job's first day. Only that one month, and only when its payslip paid less.
   */
  const startsIn = (level: PayLevel): number => {
    const before = months[level.month - 2]
    const partMonth = level === levels[0] && level.month > 1 && source.startDate > firstDay(level.month - 1) && source.startDate < firstDay(level.month)
      && before?.state === 'found' && before.grossSen !== null && before.grossSen < level.monthlySen
    return partMonth ? level.month - 1 : level.month
  }
  for (const level of levels) {
    const key = `pay:${level.month}`
    const from = startsIn(level)
    const span = Array.from({ length: level.last - from + 1 }, (_, i) => from + i).filter(held)
    const start = source.startDate > firstDay(from) ? source.startDate : firstDay(from)
    const first = span[0]
    if (first === undefined) continue
    const typed = [...new Set(span.map(m => payAt(recorded, m)).filter((sen): sen is number => sen !== undefined && !matches(sen, level)))]
    const differs = span.some(m => !matches(payAt(recorded, m), level))
    lines.push({ key, kind: 'pay', month: level.month, amountSen: level.monthlySen, date: start, differs, replaces: typed })
    if (!taken(key)) {
      // Its months stay as they were recorded.
      const was = payAt(recorded, first)
      if (was !== undefined && payAt(rates, first) !== was) rates = [...rates.filter(r => r.from !== start), { id: null, from: start, monthlySen: was }]
      continue
    }
    if (span.every(m => matches(payAt(rates, m), level))) continue
    rates = rates.filter(r => r.from < start || r.from > lastDay(level.last) || matches(r.monthlySen, level))
    if (!matches(payAt(rates, first), level)) rates = [...rates, { id: null, from: start, monthlySen: level.monthlySen }]
  }

  const bonuses = source.events.filter(e => e.kind === 'bonus')
  const removed: string[] = []
  const added: PayWrites['add'] = []
  for (const extra of extras) {
    const key = `bonus:${extra.month}`
    // A bonus cannot be dated before the job started.
    if (!held(extra.month)) continue
    const inMonth = bonuses.filter(b => b.date.slice(0, 7) === firstDay(extra.month).slice(0, 7))
    const sum = inMonth.reduce((n, b) => n + b.amountSen, 0)
    // Recorded already: one bonus of about this much, or bonuses that add up to it or more.
    const known = inMonth.some(b => near(b.amountSen, extra.amountSen)) || (inMonth.length > 0 && (near(sum, extra.amountSen) || sum > extra.amountSen))
    const [only] = inMonth
    const corrects = !known && inMonth.length === 1 && only ? only : null
    // Beside several smaller bonuses, only what they leave out is added.
    const line: PayLine = {
      key, kind: 'bonus', month: extra.month, amountSen: known || corrects ? extra.amountSen : extra.amountSen - sum,
      date: corrects?.date ?? lastDay(extra.month), differs: !known, replaces: corrects ? [corrects.amountSen] : [],
    }
    lines.push(line)
    if (known || !taken(key)) continue
    if (corrects) removed.push(corrects.id)
    added.push({ kind: 'bonus', date: line.date, amountSen: line.amountSen })
  }

  const kept = new Set(rates.map(r => r.id))
  return {
    lines,
    writes: {
      remove: [...recorded.flatMap(r => r.id !== null && !kept.has(r.id) ? [r.id] : []), ...removed],
      add: [
        ...rates.filter(r => r.id === null).sort((a, b) => a.from.localeCompare(b.from)).map(r => ({ kind: 'rate' as const, date: r.from, amountSen: r.monthlySen })),
        ...added,
      ],
    },
  }
}

/** Nothing is said once the EA form's total is in use: the pay lines and bonuses are not counted then. Only a job has payslips. */
const silent = (source: Source): boolean => source.kind !== 'job' || source.basis === 'ea'

/**
 * What a job's payslips show for a year, line by line, when any of it is not what is recorded: each pay level with the month it
 * starts, and each month's extra pay. Null when the records already say all of it, so the card says nothing.
 */
export function payChanges(year: number, months: readonly SlipMonth[], source: Source, over: boolean): { lines: PayLine[] } | null {
  if (silent(source)) return null
  const { lines } = compare(year, months, source, over, undefined)
  return lines.some(l => l.differs) ? { lines } : null
}

/** What taking the lines named in `take`, or all of them, would write. */
export function payWrites(year: number, months: readonly SlipMonth[], source: Source, over: boolean, take?: ReadonlySet<string>): PayWrites {
  return silent(source) ? { remove: [], add: [] } : compare(year, months, source, over, take).writes
}
