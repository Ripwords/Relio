import { describe, expect, it } from 'vitest'
import type { ChatMessage, ClaimState, ClaimWorth, IncomeChange, IncomeEntry, NewIncome } from '../shared/chat'
import { addFiles, chatDay, confirmPlan, findingsOf, incomeWords, isUnsure, leftLine, newId, overLimit, refusalText, savingOf, sharedChecks, shortfall, unreadable, workingOn } from '../app/utils/chat'
import { followTo } from '../app/utils/follow'

type Part = ChatMessage['parts'][number]
const reply = (id: string, ...parts: Part[]): ChatMessage => ({ id, role: 'assistant', parts })
const claims = (toolCallId: string, ...ids: string[]): Part => ({
  type: 'tool-suggest_claims', toolCallId, state: 'output-available', input: {},
  output: { suggested: ids.map(claimId => ({ claimId, label: `Claim ${claimId}`, check: null })), notCounted: [] },
})

describe('what a reply found', () => {
  it('shows a claim suggested twice once, where it was last suggested', () => {
    const found = findingsOf([reply('one', claims('a', 'x', 'y')), reply('two', claims('b', 'x', 'x'))])
    expect(found.get('one')?.claims.map(c => c.claimId)).toEqual(['y'])
    expect(found.get('two')?.claims.map(c => c.claimId)).toEqual(['x'])
  })
  it('gathers a document’s claims, what was not counted, and income', () => {
    const notCounted = { label: 'Waiver rider', amountSen: 12000, reason: 'LHDN does not allow it.', ask: null }
    const found = findingsOf([reply(
      'one',
      { type: 'tool-read_document', toolCallId: 'a', state: 'output-available', input: { documentId: 'd' }, output: { documentId: 'd', fileName: 'a.pdf', suggested: [{ claimId: 'x', label: 'Medical card', check: null }], notCounted: [notCounted] } },
      { type: 'tool-suggest_premiums', toolCallId: 'b', state: 'output-available', input: {}, output: { suggested: [], notCounted: [{ ...notCounted }] } },
      { type: 'tool-suggest_income', toolCallId: 'c', state: 'output-available', input: {}, output: { suggestionId: 's' } },
    )])
    expect(found.get('one')).toEqual({ claims: [{ claimId: 'x', label: 'Medical card', check: null }], notCounted: [notCounted], incomes: ['s'], unread: [] })
  })
  it('says which file could not be read, and leaves other problems to the reply', () => {
    const asked: ChatMessage = { id: 'q', role: 'user', metadata: { documents: [{ id: 'd', fileName: 'scan.pdf' }] }, parts: [] }
    const found = findingsOf([asked, reply(
      'one',
      { type: 'tool-read_document', toolCallId: 'a', state: 'output-available', input: { documentId: 'd' }, output: { problem: 'This model cannot read scans.' } },
      { type: 'tool-suggest_claims', toolCallId: 'b', state: 'output-available', input: {}, output: { problem: 'No such relief.' } },
    )])
    expect(found.get('one')?.unread).toEqual(['scan.pdf: This model cannot read scans.'])
    expect(found.get('one')?.claims).toEqual([])
  })
})

describe('what a reply is doing', () => {
  const asked: ChatMessage = { id: 'q', role: 'user', metadata: { documents: [{ id: 'd', fileName: 'great-east.pdf' }] }, parts: [{ type: 'text', text: 'Hi' }] }
  it.each<[string, Part[]]>([
    ['Thinking', []],
    ['Thinking', [{ type: 'step-start' }]],
    ['Reading great-east.pdf', [{ type: 'tool-read_document', toolCallId: 'a', state: 'input-available', input: { documentId: 'd' } }]],
    ['Reading your document', [{ type: 'tool-read_document', toolCallId: 'a', state: 'input-streaming', input: undefined }]],
    ['Checking your year', [{ type: 'tool-look_at_year', toolCallId: 'a', state: 'input-available', input: { year: 2026 } }]],
    ['Thinking', [claims('a', 'x')]],
    ['Writing', [claims('a', 'x'), { type: 'text', text: 'Your', state: 'streaming' }]],
  ])('says %s', (words, parts) => expect(workingOn([asked, reply('r', ...parts)])).toBe(words))
  it('says Thinking before the reply starts', () => expect(workingOn([asked])).toBe('Thinking'))
})

describe('income in words', () => {
  const words = (change: IncomeChange) => incomeWords({ id: 's', status: 'open', sourceName: 'Acme', change })
  const fresh: NewIncome = { kind: 'source', source: 'job', name: 'Acme', startDate: '2026-01-01', endDate: null, isRegular: null, pay: [], bonuses: [], entries: [], total: null }
  const paid = (amountSen: number, label: string | null = null): IncomeEntry => ({ kind: 'paid', date: '2026-03-12', amountSen, label })
  it.each<[IncomeChange, string, string[]]>([
    [{ kind: 'rate', sourceId: 'a', date: '2026-07-01', amountSen: 600000 }, 'Acme, pay change', ['RM 6,000 a month from 1 Jul 2026']],
    [{ kind: 'bonus', sourceId: 'a', date: '2026-12-15', amountSen: 100050 }, 'Acme, bonus', ['RM 1,000.50 on 15 Dec 2026']],
    [{ kind: 'end', sourceId: 'a', date: '2026-06-30' }, 'Acme, ended', ['Last day 30 Jun 2026']],
    [{ kind: 'entry', sourceId: 'a', entry: paid(200000, 'Logo for a cafe') }, 'Acme, payment', ['Logo for a cafe: RM 2,000 on 12 Mar 2026']],
    [{ kind: 'entry', sourceId: 'a', entry: { ...paid(15000), kind: 'cost' } }, 'Acme, cost', ['RM 150 on 12 Mar 2026']],
    [{ kind: 'year', sourceId: 'a', year: 2025, totalSen: 6600000, pcbSen: 0, epfSen: null, socsoSen: null }, 'Acme, figures for 2025', ['Total RM 66,000', 'PCB RM 0']],
  ])('%j', (change, title, lines) => expect(words(change)).toEqual({ title, lines, entries: null }))
  it('lists a promotion as a second line of the same job', () => {
    const pay = [{ from: '2026-01-01', monthlySen: 550000 }, { from: '2026-07-01', monthlySen: 650000 }]
    expect(words({ ...fresh, pay, bonuses: [{ date: '2026-12-15', amountSen: 300000 }], endDate: '2026-12-31' })).toEqual({
      title: 'Acme, job', entries: null,
      lines: ['RM 5,500 a month from 1 Jan 2026', 'RM 6,500 a month from 1 Jul 2026', 'Bonus RM 3,000 on 15 Dec 2026', 'Last day 31 Dec 2026'],
    })
  })
  it('says when a job started if no pay line does', () => {
    expect(words(fresh).lines).toEqual(['Started 1 Jan 2026'])
    expect(words({ ...fresh, pay: [{ from: '2026-02-01', monthlySen: 100 }] }).lines[0]).toBe('Started 1 Jan 2026')
  })
  it('shows a few entries, and folds many under their count and total', () => {
    const side: NewIncome = { ...fresh, source: 'side', isRegular: true, entries: [paid(200000, 'Logo'), { ...paid(15000, 'Fonts'), kind: 'cost' }] }
    expect(words(side)).toEqual({ title: 'Acme, side income', lines: ['Started 1 Jan 2026', 'Regular work', 'Logo: RM 2,000 on 12 Mar 2026', 'Cost, Fonts: RM 150 on 12 Mar 2026'], entries: null })
    const long = words({ ...side, entries: [...side.entries, paid(100000), paid(100000)] })
    expect(long.lines).toEqual(['Started 1 Jan 2026', 'Regular work'])
    expect(long.entries?.summary).toBe('3 payments and 1 cost, RM 3,850 after costs')
    expect(long.entries?.lines).toHaveLength(4)
    expect(words({ ...side, entries: Array.from({ length: 4 }, () => paid(1000)) }).entries?.summary).toBe('4 payments, RM 40')
  })
  it('shows one total for the year', () => {
    expect(words({ ...fresh, source: 'side', isRegular: false, total: { year: 2026, totalSen: 715000 } }).lines).toEqual(['Started 1 Jan 2026', 'One-off work', 'RM 7,150 in 2026, after costs'])
  })
})

describe('sending', () => {
  const file = (name: string): File => new File(['x'], name)
  it('stops at ten files and says so', () => {
    const picked = Array.from({ length: 12 }, (_, i) => file(`${i}.pdf`))
    expect(addFiles(picked)).toEqual({ files: picked.slice(0, 10), problem: 'A message can have up to 10 files. 2 were left out.' })
    expect(addFiles(picked.slice(0, 11)).problem).toBe('A message can have up to 10 files. 1 was left out.')
    expect(addFiles(picked.slice(0, 10)).problem).toBeNull()
  })
  it('names dropped files that cannot be read, and trusts either the name or the type', () => {
    const file = (name: string, type = '') => ({ name, type })
    expect(unreadable([file('a.pdf'), file('IMG_1.HEIC'), file('scan', 'image/png')])).toBeNull()
    expect(unreadable([file('a.pdf'), file('pay.xlsx'), file('clip.mov', 'video/quicktime')])).toBe('Only photos and PDFs can be read. Left out: pay.xlsx, clip.mov.')
  })

  it('counts characters the way the server does, without the spaces around them', () => {
    expect(overLimit(` ${'a'.repeat(4000)} `)).toBeNull()
    expect(overLimit('a'.repeat(4001))).toBe('This is 4,001 characters. A message can have up to 4,000.')
  })
  it('repeats the server’s reason, but never for a crash', () => {
    expect(refusalText(409, { statusMessage: 'AI reading is off.' })).toBe('AI reading is off.')
    expect(refusalText(500, { statusMessage: 'boom' })).toBe('Something went wrong. Try again.')
    expect(refusalText(502, 'html')).toBe('Something went wrong. Try again.')
  })
  it('makes an id without a secure connection', () => {
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
    const plain = { getRandomValues: crypto.getRandomValues.bind(crypto) }
    expect(newId(plain)).toMatch(uuid)
    expect(newId(plain)).not.toBe(newId(plain))
    expect(newId()).toMatch(uuid)
  })
})

it('dates a chat by the day in Malaysia', () => expect(chatDay('2026-07-01T17:30:00.000Z')).toBe('2 Jul 2026'))

it.each([
  [{ claimant: null, childId: null }, true],
  [{ claimant: 'child' as const, childId: null }, true],
  [{ claimant: 'child' as const, childId: 'c' }, false],
  [{ claimant: 'self' as const, childId: null }, false],
])('asks who a claim was for when nobody said: %j', (claim, unsure) => expect(isUnsure(claim)).toBe(unsure))

describe('confirming the claims on a card', () => {
  let made = 0
  const waiting = (over: { keptTwice?: string | null, claimant?: 'self' | 'child' | null, childId?: string | null } = {}) => ({ claim: { id: `c${made++}`, keptTwice: null, claimant: 'self' as const, childId: null, ...over } })

  it('confirms what is clear, and asks about the first claim nobody has said who it was for', () => {
    const [clear, unsure, other] = [waiting(), waiting({ claimant: null }), waiting({ claimant: 'child' })]
    expect(confirmPlan([clear, unsure, other])).toEqual({ confirm: [clear], ask: unsure, left: [] })
  })

  it('leaves out every claim whose document may be kept twice, so one bill is never confirmed on both copies', () => {
    const [pdf, photo, clear] = [waiting({ keptTwice: 'd1' }), waiting({ keptTwice: 'd2' }), waiting()]
    expect(confirmPlan([pdf, photo, clear])).toEqual({ confirm: [clear], ask: null, left: [pdf, photo] })
    // Pressed on that claim alone, nothing is confirmed. Who it was for is not asked either: the copy may go to the bin.
    expect(confirmPlan([waiting({ keptTwice: 'd1', claimant: null })])).toMatchObject({ confirm: [], ask: null })
  })

  it('says how many were left and why', () => {
    expect(leftLine(1)).toBe('1 was left: its document may be kept twice.')
    expect(leftLine(3)).toBe('3 were left: their documents may be kept twice.')
  })
})

describe('what a claim is worth, in words', () => {
  const worth = (over: Partial<ClaimWorth> = {}): ClaimWorth => ({ savesSen: 5000, countsSen: 100000, aloneSen: 100000, refused: null, ...over })
  const state = (w: ClaimWorth | null): ClaimState => ({ id: 'x', year: 2026, code: 'A', name: 'A', amountSen: 100000, status: 'suggested', worth: w })
  const says = (over: Partial<ClaimWorth>) => shortfall(state(worth(over)))

  it('stays quiet when all of it counts, or when that is not known', () => {
    expect([says({}), says({ countsSen: null, aloneSen: null }), shortfall(state(null))]).toEqual([null, null, null])
  })
  it('says how much counts and what uses up the limit', () => {
    expect(says({ countsSen: 60000, aloneSen: 60000 })).toBe('RM 600 of this would count. That reaches the limit.')
    expect(says({ countsSen: 60000 })).toBe('RM 600 of this would count. That reaches the limit with the claims above.')
    expect(says({ countsSen: 0, aloneSen: 0 })).toBe('Nothing more would count. The limit is already reached.')
    expect(says({ countsSen: 0 })).toBe('Nothing more would count. The claims above reach the limit.')
    expect(says({ refused: 'You switched this relief off.' })).toBe('This would not count. You switched this relief off.')
  })
  it('adds up the tax saved, and says when it could be more', () => {
    expect(savingOf([state(worth())])).toBe('Confirming it takes RM 50 off your tax, on the income recorded so far.')
    expect(savingOf([state(worth()), state(null)])).toBe('Confirming all of them takes at least RM 50 off your tax, on the income recorded so far.')
    expect([savingOf([]), savingOf([state(null)]), savingOf([state(worth({ savesSen: 0 }))])]).toEqual([null, null, null])
  })
})

describe('checks shared by several claims', () => {
  const claim = (label: string, check: string | null) => ({ label, check })
  it('says a shared one once, and names its claims unless it is for all of them', () => {
    expect(sharedChecks([claim('A', 'Look.'), claim('B', 'Look.')])).toEqual([{ check: 'Look.', text: 'Look.' }])
    expect(sharedChecks([claim('A', 'Look.'), claim('B', 'Look.'), claim('C', null)])).toEqual([{ check: 'Look.', text: 'A and B: Look.' }])
  })
  it('leaves one that belongs to a single claim', () => {
    expect(sharedChecks([claim('A', 'Look.'), claim('B', 'Ask.'), claim('C', null)])).toEqual([])
  })
})

describe('following a reply', () => {
  it('goes to the end while the exchange fits, then keeps the question at the top', () => {
    expect(followTo({ question: 300, reply: 360 }, 1000, 800, 1200)).toBe(1200)
    expect(followTo({ question: 300, reply: 360 }, 1000, 800, 5000)).toBe(1284)
  })
  it('gives a long question’s room to the reply', () => {
    expect(followTo({ question: 0, reply: 2000 }, 0, 800, 5000)).toBe(1680)
  })
})
