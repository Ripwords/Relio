import { describe, expect, it } from 'vitest'
import { payLineNote, payLineText, takenLine } from '../app/utils/payslip'
import { payChanges, payLevels, payWrites, type SlipMonth } from '../shared/pay-levels'

const RM = (n: number): number => Math.round(n * 100)
/** One month: gross alone, [gross, basic], or nothing for a month with no payslip. */
type Seen = number | [gross: number, basic: number] | undefined
const slips = (seen: Seen[]): SlipMonth[] => Array.from({ length: 12 }, (_, i): SlipMonth => {
  const s = seen[i]
  if (s === undefined) return { state: 'missing', grossSen: null, basicSen: null }
  return typeof s === 'number' ? { state: 'found', grossSen: RM(s), basicSen: null } : { state: 'found', grossSen: RM(s[0]), basicSen: RM(s[1]) }
})
const each = (n: number, s: Seen): Seen[] => Array.from({ length: n }, () => s)
/** Levels as "month: pay", extras as "month: amount". */
const found = (seen: Seen[], over = false) => {
  const { levels, extras } = payLevels(slips(seen), over)
  return { levels: levels.map(l => `${l.month}: ${l.monthlySen / 100}`), extras: extras.map(e => `${e.month}: ${e.amountSen / 100}`) }
}

describe('the pay levels a year of payslips shows', () => {
  it('is one level for a steady year', () => {
    expect(found(each(12, [5400, 5000]))).toEqual({ levels: ['1: 5400'], extras: [] })
    expect(found(each(12, 7000))).toEqual({ levels: ['1: 7000'], extras: [] })
    expect(payLevels(slips(each(12, [5400, 5000])), true).levels[0]).toEqual({ month: 1, last: 12, monthlySen: RM(5400), basicSen: RM(5000), exact: true })
  })

  it('finds a pay rise in the middle of the year, and two of them', () => {
    expect(found([...each(6, [5000, 5000]), ...each(6, [6200, 6200])])).toEqual({ levels: ['1: 5000', '7: 6200'], extras: [] })
    expect(found([...each(6, 5000), ...each(6, 6200)])).toEqual({ levels: ['1: 5000', '7: 6200'], extras: [] })
    expect(found([...each(3, [5000, 5000]), ...each(4, [5500, 5500]), ...each(5, [6200, 6200])])).toEqual({ levels: ['1: 5000', '4: 5500', '8: 6200'], extras: [] })
    expect(found([...each(3, 5000), ...each(4, 5500), ...each(5, 6200)])).toEqual({ levels: ['1: 5000', '4: 5500', '8: 6200'], extras: [] })
  })

  it('finds a rise in basic salary too small to tell from the gross', () => {
    expect(found([...each(6, [5000, 5000]), ...each(6, [5075, 5075])])).toEqual({ levels: ['1: 5000', '7: 5075'], extras: [] })
    expect(found([...each(6, 5000), ...each(6, 5075)])).toEqual({ levels: ['1: 5000'], extras: [] })
  })

  it('concludes nothing from the latest month alone, and a rise once the next month confirms it', () => {
    expect(found([...each(6, [5000, 5000]), [6200, 6200]])).toEqual({ levels: ['1: 5000'], extras: [] })
    expect(found([...each(6, 5000), 6200])).toEqual({ levels: ['1: 5000'], extras: [] })
    expect(found([...each(6, [5000, 5000]), ...each(2, [6200, 6200])])).toEqual({ levels: ['1: 5000', '7: 6200'], extras: [] })
    expect(found([...each(6, 5000), 6200, 6200])).toEqual({ levels: ['1: 5000', '7: 6200'], extras: [] })
    expect(found([5000])).toEqual({ levels: [], extras: [] })
    expect(found([])).toEqual({ levels: [], extras: [] })
  })

  it('takes one high month as extra pay, not as a new level', () => {
    // Basic salary read: the basic did not move, so it is extra even in the latest month.
    expect(found([...each(2, [5400, 5000]), [13_400, 5000], ...each(3, [5400, 5000])])).toEqual({ levels: ['1: 5400'], extras: ['3: 8000'] })
    expect(found([...each(2, [5400, 5000]), [13_400, 5000]])).toEqual({ levels: ['1: 5400'], extras: ['3: 8000'] })
    // Gross alone: extra once a later month is back at the level.
    expect(found([5000, 5000, 13_000, 5000, 5000])).toEqual({ levels: ['1: 5000'], extras: ['3: 8000'] })
  })

  it('waits on a 13th month in December from gross alone, until the year is over', () => {
    const year = [...each(11, 5000), 10_000]
    expect(found(year)).toEqual({ levels: ['1: 5000'], extras: [] })
    expect(found(year, true)).toEqual({ levels: ['1: 5000'], extras: ['12: 5000'] })
    expect(found([...each(11, [5000, 5000]), [10_000, 5000]])).toEqual({ levels: ['1: 5000'], extras: ['12: 5000'] })
  })

  it('takes a rise paid with arrears as extra pay in the month before the new level is seen', () => {
    expect(found([5000, 5000, 9000, 6200, 6200])).toEqual({ levels: ['1: 5000', '4: 6200'], extras: ['3: 4000'] })
  })

  it('offers nothing for overtime that moves the gross a little each month', () => {
    expect(found([5000, 5040, 5010, 5090, 5000, 5060, 5025, 5000])).toEqual({ levels: ['1: 5010'], extras: [] })
    expect(payLevels(slips([5000, 5040, 5010, 5090, 5000, 5060, 5025, 5000]), false).levels[0]?.exact).toBe(false)
    // With basic read, overtime of a few hundred ringgit in most months is not a bonus every month.
    expect(found([[5300, 5000], [5650, 5000], [5000, 5000], [5480, 5000], [5900, 5000], [5120, 5000], [5700, 5000], [5350, 5000]])).toEqual({ levels: ['1: 5350'], extras: [] })
    // A real bonus still stands out from pay that moves.
    expect(found([[5300, 5000], [5650, 5000], [5000, 5000], [5480, 5000], [13_300, 5000], [5120, 5000], [5700, 5000], [5350, 5000]])).toEqual({ levels: ['1: 5350'], extras: ['5: 7950'] })
    // A small extra, such as a claim paid back, is not offered.
    expect(found([...each(3, [5000, 5000]), [5300, 5000], ...each(3, [5000, 5000])])).toEqual({ levels: ['1: 5000'], extras: [] })
  })

  it('ignores a low month: unpaid leave, or the first or last part month of a job', () => {
    expect(found([7000, 7000, 7000, 4200, 7000, 7000])).toEqual({ levels: ['1: 7000'], extras: [] })
    expect(found([...each(3, [7000, 7000]), [4200, 7000], ...each(2, [7000, 7000])])).toEqual({ levels: ['1: 7000'], extras: [] })
    expect(found([...each(3, [7000, 7000]), [4200, 4200], ...each(2, [7000, 7000])])).toEqual({ levels: ['1: 7000'], extras: [] })
    // Started on the 18th of March, left on the 10th of September.
    expect(found([undefined, undefined, 3160, 7000, 7000, 7000, 7000, 7000, 2330], true)).toEqual({ levels: ['4: 7000'], extras: [] })
    expect(found([undefined, undefined, [3160, 3160], ...each(5, [7000, 7000]), [2330, 2330]], true)).toEqual({ levels: ['4: 7000'], extras: [] })
  })

  it('carries a level across a missing month only when both sides agree, and starts a change at the first month that shows it', () => {
    expect(found([5000, 5000, undefined, 5000, 5000])).toEqual({ levels: ['1: 5000'], extras: [] })
    expect(found([5000, 5000, undefined, undefined, 6200, 6200])).toEqual({ levels: ['1: 5000', '5: 6200'], extras: [] })
    expect(found([5000, undefined, 5000, undefined, 6200, undefined, 6200])).toEqual({ levels: ['1: 5000', '5: 6200'], extras: [] })
    expect(found([undefined, undefined, undefined, undefined, undefined, undefined, [6200, 6200], [6200, 6200]])).toEqual({ levels: ['7: 6200'], extras: [] })
    expect(payLevels(slips([5000, 5000, undefined, undefined, 6200, 6200]), false).levels.map(l => l.last)).toEqual([2, 6])
  })

  it('sees a bonus on a payslip of its own as extra pay, the month\u2019s payslips being added together', () => {
    // The bonus slip prints no basic salary, so the month's basic is the pay slip's.
    expect(found([...each(2, [5000, 5000]), [13_000, 5000], ...each(2, [5000, 5000])])).toEqual({ levels: ['1: 5000'], extras: ['3: 8000'] })
    // It reprints the basic salary, so the month shows twice the basic: still one odd month.
    expect(found([...each(2, [5000, 5000]), [13_000, 10_000], ...each(2, [5000, 5000])])).toEqual({ levels: ['1: 5000'], extras: ['3: 8000'] })
  })

  it('compares gross throughout when too few payslips show a basic salary, and skips a month without one otherwise', () => {
    // Old readings: only two of eight show basic salary.
    expect(found([...each(3, 5400), ...each(3, 6600), [6600, 6200], [6600, 6200]])).toEqual({ levels: ['1: 5400', '4: 6600'], extras: [] })
    // One month's basic was not read: its level is not known, and the level runs across it.
    expect(found([...each(3, [5400, 5000]), 5400, ...each(3, [5400, 5000])])).toEqual({ levels: ['1: 5400'], extras: [] })
    expect(found([...each(3, [5400, 5000]), 9400, ...each(3, [5400, 5000])])).toEqual({ levels: ['1: 5400'], extras: ['4: 4000'] })
  })

  it('leaves out a month in doubt or without a gross', () => {
    const months = slips(each(4, 5000))
    months[1] = { state: 'disagree', grossSen: null, basicSen: null }
    months[2] = { state: 'found', grossSen: null, basicSen: null }
    expect(payLevels(months, false).levels).toEqual([{ month: 1, last: 4, monthlySen: RM(5000), basicSen: null, exact: true }])
  })
})

type Source = Parameters<typeof payChanges>[2]
const job = (pay: [from: string, monthly: number][], over: Partial<Source> = {}): Source => ({
  kind: 'job', startDate: '2024-01-01', endDate: null, basis: 'estimate', events: [],
  pay: pay.map(([from, monthly], i) => ({ id: `line${i + 1}`, from, monthlySen: RM(monthly) })), ...over,
})
const bonus = (date: string, amount: number, id = `bonus-${date}`) => ({ id, kind: 'bonus' as const, date, amountSen: RM(amount), label: null })
const changes = (seen: Seen[], source: Source, over = false) => payChanges(2026, slips(seen), source, over)
/** Each line as the card words it, tersely: what, how much, since when, and what it replaces. A line already recorded is in brackets. */
const said = (seen: Seen[], source: Source, over = false): string[] | null => changes(seen, source, over)?.lines.map((l) => {
  const text = `${l.kind} ${l.amountSen / 100} @${l.date}${l.replaces.length ? ` replaces ${l.replaces.map(r => r / 100).join('+')}` : ''}`
  return l.differs ? text : `(${text})`
}) ?? null
const writes = (seen: Seen[], source: Source, take?: string[], over = false) => payWrites(2026, slips(seen), source, over, take ? new Set(take) : undefined)

describe('what the payslips show against the pay recorded', () => {
  const rise = [...each(6, [5000, 5000]), ...each(6, [6200, 6200])]

  it('says nothing when the records already say it', () => {
    expect(changes(rise, job([['2024-01-01', 5000], ['2026-07-01', 6200]]))).toBeNull()
    expect(changes(each(12, 7000), job([['2024-01-01', 7000]]))).toBeNull()
    expect(changes([], job([['2024-01-01', 7000]]))).toBeNull()
    // Pay that moves a little is the pay recorded, within what it moves by.
    expect(changes([5000, 5040, 5010, 5090, 5000, 5060], job([['2024-01-01', 5000]]))).toBeNull()
    // A rise recorded from the middle of its month counts for that month.
    expect(changes(rise, job([['2024-01-01', 5000], ['2026-07-15', 6200]]))).toBeNull()
  })

  it('adds a pay line for a rise that is not recorded, and lists the level that is', () => {
    const source = job([['2024-01-01', 5000]])
    expect(said(rise, source)).toEqual(['(pay 5000 @2026-01-01)', 'pay 6200 @2026-07-01 replaces 5000'])
    expect(writes(rise, source)).toEqual({ remove: [], add: [{ kind: 'rate', date: '2026-07-01', amountSen: RM(6200) }] })
  })

  it('replaces what was typed, and shows it', () => {
    const source = job([['2026-01-01', 9500]], { startDate: '2026-01-01' })
    expect(said(each(8, 7000), source)).toEqual(['pay 7000 @2026-01-01 replaces 9500'])
    expect(writes(each(8, 7000), source)).toEqual({ remove: ['line1'], add: [{ kind: 'rate', date: '2026-01-01', amountSen: RM(7000) }] })
    // A line from an earlier year is left as it is: this year's pay starts in January.
    const older = job([['2024-01-01', 9500]])
    expect(said(each(8, 7000), older)).toEqual(['pay 7000 @2026-01-01 replaces 9500'])
    expect(writes(each(8, 7000), older)).toEqual({ remove: [], add: [{ kind: 'rate', date: '2026-01-01', amountSen: RM(7000) }] })
  })

  it('takes away a pay line the payslips contradict, and says so', () => {
    // Recorded: a rise in May to 7,000. The payslips: 5,500 until June, 6,200 from July.
    const source = job([['2024-01-01', 5000], ['2026-05-01', 7000]])
    const seen = [...each(6, 5500), ...each(6, 6200)]
    expect(said(seen, source)).toEqual(['pay 5500 @2026-01-01 replaces 5000+7000', 'pay 6200 @2026-07-01 replaces 7000'])
    expect(writes(seen, source)).toEqual({ remove: ['line2'], add: [{ kind: 'rate', date: '2026-01-01', amountSen: RM(5500) }, { kind: 'rate', date: '2026-07-01', amountSen: RM(6200) }] })
  })

  it('keeps a change the person recorded for months no payslip covers', () => {
    const source = job([['2024-01-01', 5000], ['2026-10-01', 8000]])
    expect(writes([...each(3, 5000), ...each(3, 6200)], source)).toEqual({ remove: [], add: [{ kind: 'rate', date: '2026-04-01', amountSen: RM(6200) }] })
  })

  it('starts at the job\u2019s first day when that is inside the month, and offers pay for a job that has none', () => {
    const source = job([], { startDate: '2026-03-18' })
    expect(said([undefined, undefined, 7000, 7000, 7000], source)).toEqual(['pay 7000 @2026-03-18'])
  })

  it('takes the part month a job starts with as the same pay, so the level runs from the job\u2019s first day', () => {
    const part = [undefined, undefined, 3160, 7000, 7000, 7000]
    expect(said(part, job([], { startDate: '2026-03-18' }))).toEqual(['pay 7000 @2026-03-18'])
    // The pay typed for the job is corrected as one line, not split at the first whole month.
    const typed = job([['2026-03-18', 6500]], { startDate: '2026-03-18' })
    expect(said(part, typed)).toEqual(['pay 7000 @2026-03-18 replaces 6500'])
    expect(writes(part, typed)).toEqual({ remove: ['line1'], add: [{ kind: 'rate', date: '2026-03-18', amountSen: RM(7000) }] })
    expect(changes(part, job([['2026-03-18', 7000]], { startDate: '2026-03-18' }))).toBeNull()
    // Only the month the job started in, and only when it paid less: a whole first month at other pay says nothing about the level.
    expect(said([undefined, undefined, 3160, 7000, 7000], job([], { startDate: '2026-03-01' }))).toEqual(['pay 7000 @2026-04-01'])
    expect(said([undefined, undefined, 9000, 7000, 7000], job([], { startDate: '2026-03-18' }))).toEqual(['pay 7000 @2026-04-01', 'bonus 2000 @2026-03-31'])
    expect(said([undefined, 3160, undefined, 7000, 7000], job([], { startDate: '2026-02-18' }))).toEqual(['pay 7000 @2026-04-01'])
  })

  it('offers a bonus that is not recorded, on the last day of its month', () => {
    const seen = [...each(2, [5000, 5000]), [13_000, 5000], ...each(3, [5000, 5000])]
    const source = job([['2024-01-01', 5000]])
    expect(said(seen, source)).toEqual(['(pay 5000 @2026-01-01)', 'bonus 8000 @2026-03-31'])
    expect(writes(seen, source)).toEqual({ remove: [], add: [{ kind: 'bonus', date: '2026-03-31', amountSen: RM(8000) }] })
    expect(changes(seen, source)?.lines.map(l => l.key)).toEqual(['pay:1', 'bonus:3'])
  })

  it('does not offer a bonus already recorded that month', () => {
    const seen = [...each(2, [5000, 5000]), [13_000, 5000], ...each(3, [5000, 5000])]
    const pay: [string, number][] = [['2024-01-01', 5000]]
    expect(changes(seen, job(pay, { events: [bonus('2026-03-25', 8000)] }))).toBeNull()
    // Typed from memory, RM 50 out.
    expect(changes(seen, job(pay, { events: [bonus('2026-03-25', 7950)] }))).toBeNull()
    // Recorded in two parts.
    expect(changes(seen, job(pay, { events: [bonus('2026-03-05', 3000, 'a'), bonus('2026-03-25', 5000, 'b')] }))).toBeNull()
    // In another month it is another bonus.
    expect(said(seen, job(pay, { events: [bonus('2026-04-25', 8000)] }))).toEqual(['(pay 5000 @2026-01-01)', 'bonus 8000 @2026-03-31'])
    // One recorded that month for a different amount is corrected, visibly.
    const typed = job(pay, { events: [bonus('2026-03-25', 5000, 'typed')] })
    expect(said(seen, typed)).toEqual(['(pay 5000 @2026-01-01)', 'bonus 8000 @2026-03-25 replaces 5000'])
    expect(writes(seen, typed)).toEqual({ remove: ['typed'], add: [{ kind: 'bonus', date: '2026-03-25', amountSen: RM(8000) }] })
  })

  it('says nothing once the EA form\u2019s total is in use, or for income that is not a job', () => {
    expect(changes(rise, job([['2024-01-01', 5000]], { basis: 'ea' }))).toBeNull()
    expect(changes(rise, job([], { kind: 'side' }))).toBeNull()
  })

  it('writes only the lines taken, and leaves the months of a line not taken as they were recorded', () => {
    const seen = [...each(3, [5000, 5000]), [13_000, 5000], ...each(2, [5000, 5000]), ...each(6, [6200, 6200])]
    const source = job([['2026-01-01', 4800]], { startDate: '2026-01-01' })
    expect(said(seen, source)).toEqual(['pay 5000 @2026-01-01 replaces 4800', 'pay 6200 @2026-07-01 replaces 4800', 'bonus 8000 @2026-04-30'])
    expect(writes(seen, source, ['bonus:4'])).toEqual({ remove: [], add: [{ kind: 'bonus', date: '2026-04-30', amountSen: RM(8000) }] })
    expect(writes(seen, source, ['pay:7'])).toEqual({ remove: [], add: [{ kind: 'rate', date: '2026-07-01', amountSen: RM(6200) }] })
    // Only the first level: July onwards stays at what was typed.
    expect(writes(seen, source, ['pay:1'])).toEqual({ remove: ['line1'], add: [{ kind: 'rate', date: '2026-01-01', amountSen: RM(5000) }, { kind: 'rate', date: '2026-07-01', amountSen: RM(4800) }] })
    expect(writes(seen, source, [])).toEqual({ remove: [], add: [] })
  })

  it('is worded as the card lists it', () => {
    const seen = [...each(3, [5000, 5000]), [13_000, 5000], ...each(2, [5000, 5000]), ...each(6, [6200, 6200])]
    const lines = changes(seen, job([['2024-01-01', 5000], ['2026-06-01', 5800]]))?.lines ?? []
    expect(lines.map(l => `${payLineText(l)} \u00B7 ${payLineNote(l)}`)).toEqual([
      'RM 5,000 a month from January \u00B7 Replaces RM 5,800', 'RM 6,200 a month from July \u00B7 Replaces RM 5,800', 'Bonus RM 8,000 in April \u00B7 New',
    ])
    // The message that offers Undo stays one short line: a single line as the card words it, several as a count.
    expect(takenLine(lines.slice(0, 1))).toBe('RM 5,000 a month from January')
    expect(takenLine(lines.slice(1))).toBe('1 pay line and 1 bonus')
    expect(takenLine(lines)).toBe('2 pay lines and 1 bonus')
    expect(takenLine(lines.slice(0, 2))).toBe('2 pay lines')
    expect(takenLine([lines[2]!, lines[2]!])).toBe('2 bonuses')
    const started = changes([undefined, undefined, 7000, 7000, 7000], job([], { startDate: '2026-03-18' }))?.lines ?? []
    expect(started.map(payLineText)).toEqual(['RM 7,000 a month from 18 Mar'])
    expect(payLineNote({ differs: false, replaces: [] })).toBe('Recorded')
    expect(payLineNote({ differs: true, replaces: [RM(5000), RM(7000)] })).toBe('Replaces RM 5,000 and RM 7,000')
  })

  it('offers the usual gross of a level, not the basic salary, because allowances are pay too', () => {
    expect(said(each(6, [5400, 5000]), job([['2024-01-01', 5000]]))).toEqual(['pay 5400 @2026-01-01 replaces 5000'])
  })
})
