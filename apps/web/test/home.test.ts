import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { Db } from '../db/client'
import { cycleSteps, daysUntil, eaFormDay, incomeMonths, reliefBars, standFigure, standOf, stepText, stepWhen, todoItems, type TodoExtras } from '../app/utils/home'
import { addClaim } from '../server/services/claims'
import { fileYear } from '../server/services/filing'
import { addEvent, addSource, setSourceYear } from '../server/services/income'
import { addTaxpayer, savePersonYear } from '../server/services/people'
import { defaultYear, yearView } from '../server/services/year'
import { RM, emptyTables, testDb } from './db'

let db: Db
beforeAll(async () => { db = await testDb() })
beforeEach(() => emptyTables(db))

async function person(): Promise<string> {
  const p = await addTaxpayer(db, { name: 'Aina', birthDate: '1990-05-01', gender: 'female' })
  await savePersonYear(db, p.id, 2026, { maritalStatus: 'single', facts: { selfIsDisabled: false, isCitizen: true } })
  return p.id
}
const job = (personId: string, monthly = 8000) => addSource(db, { personId, kind: 'job', name: 'Employer', startDate: '2026-01-01', endDate: null, monthlySen: RM(monthly) })
const ea = (sourceId: string, pcb: number) => setSourceYear(db, sourceId, 2026, { totalSen: RM(96_000), pcbSen: RM(pcb), epfSen: RM(10_560), socsoSen: RM(300) })
const steps = async (id: string, today: string) => cycleSteps(await yearView(db, id, 2026, today), today).map(s => `${s.key} ${s.date} ${s.days}`)

describe('what is next in the cycle', () => {
  it('counts the days to the last day of the year, then the EA form, the opening and the due date', async () => {
    const id = await person()
    await job(id)
    expect(await steps(id, '2026-12-27')).toEqual(['spend 2026-12-31 4', 'ea 2027-02-28 63', 'opens 2027-03-01 64', 'due 2027-04-30 124'])
    expect(await steps(id, '2027-01-15')).toEqual(['ea 2027-02-28 44', 'opens 2027-03-01 45', 'due 2027-04-30 105'])
    expect(await steps(id, '2027-03-01')).toEqual(['opens 2027-03-01 0', 'due 2027-04-30 60'])
  })
  it('drops the EA form once its figures are in', async () => {
    const id = await person()
    const j = await job(id)
    await ea(j.id, 6000)
    expect(await steps(id, '2027-01-15')).toEqual(['opens 2027-03-01 45', 'due 2027-04-30 105'])
  })
  it('says the return is overdue after its last day, and nothing once it is filed', async () => {
    const id = await person()
    const j = await job(id)
    await ea(j.id, 6000)
    expect(await steps(id, '2027-05-01')).toEqual(['late 2027-04-30 -1'])
    await fileYear(db, { personId: id, year: 2026, filedOn: '2027-05-01', type: 'separate' }, '2027-05-01')
    expect(await steps(id, '2027-05-02')).toEqual([])
  })
  it('uses the dates of Form B for regular side work, with no EA form to wait for', async () => {
    const id = await person()
    await addSource(db, { personId: id, kind: 'side', name: 'Shop', startDate: '2026-01-01', isRegular: true, entries: [{ kind: 'paid', date: '2026-03-01', amountSen: RM(40_000), label: null }] })
    const view = await yearView(db, id, 2026, '2027-05-01')
    expect(view.form).toBe('B')
    const found = cycleSteps(view, '2027-05-01')
    expect(found.map(s => `${s.key} ${s.date}`)).toEqual(['due 2027-06-30'])
    expect(stepText(found[0]!, view).label).toBe('Form B due')
  })
  it('still names every date with no income recorded, and none that has passed', async () => {
    const id = await person()
    expect(await steps(id, '2026-12-27')).toEqual(['spend 2026-12-31 4', 'ea 2027-02-28 63', 'opens 2027-03-01 64', 'due 2027-04-30 124'])
    expect(await steps(id, '2027-05-01')).toEqual([])
  })
  it('moves to the later date for filing online once the paper date has passed', () => {
    const view = { year: 2025, filed: null, sources: [{ kind: 'job', basis: 'ea' }], due: '2026-04-30', dueOnline: '2026-05-15', missingEa: [], form: 'BE' } as unknown as Parameters<typeof cycleSteps>[0] & { form: 'BE' }
    const [before] = cycleSteps(view, '2026-04-20')
    expect(stepText(before!, view)).toEqual({ label: 'Form BE due', note: 'e-Filing is accepted until 15 May.' })
    const [after] = cycleSteps(view, '2026-05-02')
    expect(after).toMatchObject({ key: 'due', date: '2026-05-15', days: 13 })
    expect(stepText(after!, view).label).toBe('Form BE due through e-Filing')
    expect(cycleSteps(view, '2026-05-16')).toMatchObject([{ key: 'late', date: '2026-05-15' }])
  })
  it('words the days left', () => {
    expect(daysUntil('2026-12-27', '2026-12-31')).toBe(4)
    expect(eaFormDay(2027)).toBe('2028-02-29')
    const when = (days: number, key: 'spend' | 'ea' = 'spend') => stepWhen({ key, date: '2027-02-28', days })
    expect([when(0), when(1), when(4), when(30), when(31), when(63, 'ea')]).toEqual(['Today', 'Tomorrow', '4 days', '30 days', '28 Feb', 'By 28 Feb'])
  })
})

describe('which year Home opens on', () => {
  it('stays on last year when only receipts are recorded for it, until it is filed or the season ends', async () => {
    const id = await person()
    await addClaim(db, { personId: id, year: 2026, code: 'LIFESTYLE', amountSen: RM(500), claimant: 'self', status: 'confirmed' })
    expect(await defaultYear(db, id, '2026-12-27')).toBe(2026)
    expect(await defaultYear(db, id, '2027-03-10')).toBe(2026)
    expect(await defaultYear(db, id, '2027-07-16')).toBe(2027)
  })
  it('opens this year when nothing is recorded for the last one', async () => {
    const id = await person()
    expect(await defaultYear(db, id, '2027-03-10')).toBe(2027)
  })
})

describe('where you stand', () => {
  it('has nothing to say without income, and an estimate while the tax taken from pay is not known', async () => {
    const id = await person()
    expect(standOf(await yearView(db, id, 2026, '2026-12-27'))).toEqual({ kind: 'noIncome' })
    await job(id)
    const stand = standOf(await yearView(db, id, 2026, '2026-12-27'))
    expect(stand).toMatchObject({ kind: 'estimate', outcome: null, paidSen: null, partial: false })
    if (stand.kind !== 'estimate') throw new Error('no estimate')
    expect(standFigure(stand, 2026).label).toBe('Estimated tax for 2026')
  })
  it('leads with the refund or what is left once the tax already paid is known', async () => {
    const id = await person()
    const j = await job(id)
    await ea(j.id, 9000)
    const view = await yearView(db, id, 2026, '2027-03-10')
    const stand = standOf(view)
    if (stand.kind !== 'estimate') throw new Error('no estimate')
    expect(stand.paidSen).toBe(RM(9000))
    expect(stand.outcome).toBe('refund')
    expect(standFigure(stand, 2026)).toEqual({ label: 'Likely refund for 2026', amount: `RM ${new Intl.NumberFormat('en-MY').format(Math.round((RM(9000) - view.confirmed.taxSen) / 100))}` })

    await ea(j.id, 100)
    const owing = standOf(await yearView(db, id, 2026, '2027-03-10'))
    if (owing.kind !== 'estimate') throw new Error('no estimate')
    expect(owing.outcome).toBe('toPay')
    expect(owing.balance?.highSen).toBe(view.confirmed.taxSen - RM(100))
    expect(standFigure(owing, 2026).label).toBe('Likely left to pay for 2026')
  })
  it('does not pick a side when the two ends of the estimate disagree', () => {
    const stand = standOf({ year: 2026, filed: null, owed: [], sources: [{ basis: 'estimate' }], confirmed: { taxSen: 500_00 }, possible: { taxSen: 300_00 }, balance: { lowSen: -100_00, highSen: 100_00 } } as unknown as Parameters<typeof standOf>[0])
    if (stand.kind !== 'estimate') throw new Error('no estimate')
    expect(stand.outcome).toBe('either')
    expect(standFigure(stand, 2026)).toEqual({ label: 'Estimated tax for 2026', amount: 'RM 300 to RM 500' })
  })
  it('shows what was filed, with the money still to move', async () => {
    const id = await person()
    const j = await job(id)
    await ea(j.id, 9000)
    await fileYear(db, { personId: id, year: 2026, filedOn: '2027-03-10', type: 'separate' }, '2027-03-10')
    const view = await yearView(db, id, 2026, '2027-03-11')
    const stand = standOf(view)
    expect(stand).toMatchObject({ kind: 'filed', filedOn: '2027-03-10', taxSen: view.confirmed.taxSen })
    if (stand.kind !== 'filed') throw new Error('not filed')
    expect(stand.owed?.sen).toBe(view.confirmed.taxSen - RM(9000))
  })
})

describe('the reliefs chart', () => {
  it('puts the room worth the most tax first while the year is open, and what was used first once it is over', async () => {
    const id = await person()
    await job(id)
    await addClaim(db, { personId: id, year: 2026, code: 'LIFESTYLE', amountSen: RM(2500), claimant: 'self', status: 'confirmed' })
    const view = await yearView(db, id, 2026, '2026-12-27')
    const open = reliefBars(view, true)
    expect(open.bars[0]!.worthSen).toBeGreaterThan(0)
    expect(open.bars.map(b => b.worthSen)).toEqual([...open.bars.map(b => b.worthSen)].sort((a, b) => b - a))
    expect(open.lead).toBe(5)
    expect(open.automaticSen).toBeGreaterThan(0)
    const used = open.bars.find(b => b.name === view.confirmed.reliefs.find(r => r.code === 'LIFESTYLE')?.name)
    expect(used).toMatchObject({ usedSen: RM(2500), capSen: RM(2500), leftSen: 0, share: 100 })
    expect(reliefBars(view, false).bars[0]!.usedSen).toBeGreaterThan(0)
  })
})

describe('income by month', () => {
  it('follows a raise, a bonus and side payments, and marks the months ahead', async () => {
    const id = await person()
    const j = await job(id, 5000)
    await addEvent(db, j.id, { kind: 'rate', date: '2026-07-01', amountSen: RM(6000) })
    await addEvent(db, j.id, { kind: 'bonus', date: '2026-12-15', amountSen: RM(3000) })
    await addSource(db, { personId: id, kind: 'side', name: 'Tutoring', startDate: '2026-01-01', isRegular: false, entries: [{ kind: 'paid', date: '2026-03-05', amountSen: RM(800), label: null }, { kind: 'cost', date: '2026-03-06', amountSen: RM(100), label: null }] })
    const view = await yearView(db, id, 2026, '2026-11-20')
    const { months, mostSen, charted } = incomeMonths(2026, view.sources, '2026-11-20')
    expect(charted).toBe(true)
    expect(months.map(m => m.paySen / 100)).toEqual([5000, 5000, 5000, 5000, 5000, 5000, 6000, 6000, 6000, 6000, 6000, 6000])
    expect(months[2]).toMatchObject({ sideSen: RM(700), ahead: false })
    expect(months[11]).toMatchObject({ bonusSen: RM(3000), ahead: true })
    expect(mostSen).toBe(RM(9000))
  })
  it('has nothing to draw for a year known only by a total', () => {
    expect(incomeMonths(2026, [{ kind: 'other', pay: [], events: [], startDate: '2026-01-01', endDate: null, sen: RM(12_000) }], '2026-12-27')).toMatchObject({ charted: false, totalSen: RM(12_000) })
  })
})

describe('what is left to do', () => {
  const none: TodoExtras = { today: '2026-12-27', asked: null, eaInTimeline: null, emails: 0, lockedMailbox: null, notices: [] }
  it('is empty when nothing waits, and lists each open thing once', async () => {
    const id = await person()
    await job(id)
    const view = await yearView(db, id, 2026, '2026-12-27')
    expect(todoItems(view, none)).toEqual([])
    const items = todoItems(view, { ...none, emails: 3, lockedMailbox: 'aina@example.com', notices: [{ title: 'Backups have stopped', description: 'No backup has finished recently.', to: '/settings#backup' }] })
    expect(items.map(i => i.label)).toEqual(['3 emails to look at', 'Relio can no longer read your email', 'Backups have stopped'])
    expect(items[2]).toMatchObject({ to: { path: '/settings', hash: '#backup' }, warning: true })
  })
  it('asks for the EA form after the year ends, unless the card or the timeline already does', async () => {
    const id = await person()
    const j = await job(id)
    const view = await yearView(db, id, 2026, '2027-03-10')
    const after = { ...none, today: '2027-03-10' }
    expect(todoItems(view, after).map(i => i.key)).toContain(`ea-${j.id}`)
    expect(todoItems(view, { ...after, eaInTimeline: j.id }).map(i => i.key)).not.toContain(`ea-${j.id}`)
    expect(todoItems(view, { ...after, asked: 'eaMissing' }).map(i => i.key)).not.toContain(`ea-${j.id}`)
  })
})
