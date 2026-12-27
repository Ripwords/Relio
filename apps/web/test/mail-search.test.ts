import { describe, expect, it } from 'vitest'
import { asked, gmailTokenText, isMailLink, linkName, mailLinkNumbers, onlyMailLinks, parseMailLink, piecesOf, withoutMailLinks } from '../shared/mail-link'
import { matchOf, monthNamed, monthSpellings, payslipQueries, pickFor, pickMatches, sameSite, shapeOf, stableWords, wordsQueries, type KnownMail } from '../server/lib/mail-search'

const known: KnownMail[] = [
  { from: 'Payroll <payroll@kedai-contoh.example>', subject: 'Monthly statement for March 2026', files: ['KC_0042_Mar2026.pdf'] },
  { from: 'Payroll <payroll@kedai-contoh.example>', subject: 'Monthly statement for April 2026', files: ['KC_0042_Apr2026.pdf'] },
]

describe('one month in the ways it is written', () => {
  it('spells it in English, Malay, with numbers and year first', () => {
    expect(monthSpellings('2026-10')).toEqual(expect.arrayContaining(['Oct 2026', 'October 2026', 'Oktober 2026', '10/2026', '2026-10', '202610']))
  })
  it('reads the month a subject or file name is for', () => {
    expect(monthNamed('Monthly statement for March 2026')).toBe('2026-03')
    expect(monthNamed('KC_0042_Mar2026.pdf')).toBe('2026-03')
    expect(monthNamed('Slip gaji Oktober 2026')).toBe('2026-10')
    expect(monthNamed('payslip 05/2026')).toBe('2026-05')
    expect(monthNamed('payslip-2026-09.pdf')).toBe('2026-09')
    expect(monthNamed('Your statement')).toBeNull()
    // A whole date is a day, not a month to match on.
    expect(monthNamed('Sent 04/05/2026')).toBeNull()
  })
  it('sees two months of one payroll run as the same shape', () => {
    expect(shapeOf('KC_0042_Mar2026.pdf')).toBe(shapeOf('KC_0042_Oct2026.pdf'))
    expect(shapeOf('Monthly statement for March 2026')).toBe(shapeOf('Monthly statement for September 2026'))
    expect(stableWords(known.map(k => k.subject))).toEqual(['monthly', 'statement', 'for'])
  })
})

describe('building the search for a missing payslip', () => {
  const queries = payslipQueries({ period: '2026-05', known }, false)
  const days = { since: '2026-05-01', before: '2026-07-15' }

  it('asks for the known sender first, then its domain, then a subject word, pay words and the month', () => {
    expect(queries[0]).toEqual({ from: 'payroll@kedai-contoh.example', ...days })
    expect(queries[1]).toEqual({ from: '@kedai-contoh.example', ...days })
    expect(queries[2]).toEqual({ subject: 'statement', ...days })
    expect(queries[3]).toEqual({ any: [{ subject: 'payslip' }, { subject: 'pay slip' }, { subject: 'salary' }, { subject: 'payroll' }, { subject: 'gaji' }], ...days })
    expect(queries[4]?.any).toEqual(expect.arrayContaining([{ text: 'May 2026' }, { text: 'Mei 2026' }, { text: '05/2026' }, { text: '2026-05' }]))
    expect(queries).toHaveLength(5)
  })
  it('asks Gmail in its own words as well, only when the server understands them', () => {
    const raw = payslipQueries({ period: '2026-05', known }, true).at(-1)?.raw
    expect(raw).toBe('has:attachment after:2026/04/30 before:2026/07/15 ("payslip" OR "pay slip" OR "salary" OR "payroll" OR "gaji" OR from:payroll@kedai-contoh.example)')
    expect(queries.some(q => q.raw)).toBe(false)
  })
  it('does not take everyone at a shared mail service for the same sender', () => {
    const own = payslipQueries({ period: '2026-05', known: [{ from: 'boss@gmail.com', subject: 'Gaji', files: [] }] }, false)
    expect(own.some(q => q.from === '@gmail.com')).toBe(false)
  })
  it('still asks with nothing known', () => {
    expect(payslipQueries({ period: '2026-05', known: [] }, false)).toHaveLength(2)
  })
})

describe('telling how well an email fits', () => {
  const hunt = { period: '2026-05', known }
  it('ticks only the same sender with the same pattern', () => {
    expect(matchOf({ from: 'Payroll <payroll@kedai-contoh.example>', subject: 'Monthly statement for May 2026', attachments: ['KC_0042_May2026.pdf'] }, hunt).likely).toBe(true)
    expect(matchOf({ from: 'Payroll <payroll@kedai-contoh.example>', subject: 'Office closed on Friday', attachments: [] }, hunt).likely).toBe(false)
    expect(matchOf({ from: 'Someone <someone@lain.example>', subject: 'Monthly statement for May 2026', attachments: [] }, hunt).likely).toBe(false)
  })
  it('does not take the next month for this one', () => {
    const june = matchOf({ from: 'Payroll <payroll@kedai-contoh.example>', subject: 'Monthly statement for June 2026', attachments: ['KC_0042_Jun2026.pdf'] }, hunt)
    expect(june).toMatchObject({ likely: false, fits: false })
  })
  it('puts the surer ones first', () => {
    const sure = matchOf({ from: 'payroll@kedai-contoh.example', subject: 'Monthly statement for May 2026', attachments: ['KC_0042_May2026.pdf'] }, hunt)
    const maybe = matchOf({ from: 'hr@kedai-contoh.example', subject: 'Your salary', attachments: [] }, hunt)
    const other = matchOf({ from: 'shop@lain.example', subject: 'May 2026 sale', attachments: [] }, hunt)
    expect(sure.rank).toBeGreaterThan(maybe.rank)
    expect(maybe).toMatchObject({ likely: false, fits: true })
    // Mentioning the month is not enough, nor is coming from the same sender.
    expect(other.fits).toBe(false)
    expect(matchOf({ from: 'payroll@kedai-contoh.example', subject: 'Office closed on Friday', attachments: [] }, hunt).fits).toBe(false)
  })
})

/** Writes a text the way Gmail writes the last part of its links, to make tokens that are nobody's. */
function gmailToken(text: string): string {
  const base64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
  const letters = 'BCDFGHJKLMNPQRSTVWXZbcdfghjklmnpqrstvwxz'
  let number = 0n
  for (const c of btoa(text).replace(/=+$/, '')) number = number * 64n + BigInt(base64.indexOf(c))
  let token = ''
  for (; number > 0n; number /= 40n) token = letters[Number(number % 40n)] + token
  return token
}

describe('what was typed or pasted', () => {
  const THREAD = '1850000000000012345'
  it('takes plain words as they are', () => {
    expect(parseMailLink('  kedai contoh  ')).toEqual({ kind: 'words', words: 'kedai contoh' })
    expect(wordsQueries('kedai contoh', '2026-12', false)).toEqual([{ any: [{ from: 'kedai contoh' }, { subject: 'kedai contoh' }, { text: 'kedai contoh' }], since: '2026-12-01', before: '2027-01-01' }])
    expect(wordsQueries('kedai', null, true)).toEqual([{ any: [{ from: 'kedai' }, { subject: 'kedai' }, { text: 'kedai' }] }, { raw: 'kedai' }])
  })
  it('reads the conversation a Gmail link points to from its last part, whatever view it was copied in', () => {
    const token = gmailToken(`f:${THREAD}`)
    expect(token).toMatch(/^[BCDFGHJKLMNPQRSTVWXZbcdfghjklmnpqrstvwxz]{30,34}$/)
    expect(gmailTokenText(token)).toBe(`f:${THREAD}`)
    for (const view of ['inbox', 'search/payslip', 'label/Bank+notices', 'all', 'starred']) {
      expect(parseMailLink(`https://mail.google.com/mail/u/0/#${view}/${token}`)).toEqual({ kind: 'gmailThread', id: THREAD })
    }
    expect(parseMailLink(`https://mail.google.com/mail/u/1/#inbox/${gmailToken(`thread-f:${THREAD}`)}`)).toEqual({ kind: 'gmailThread', id: THREAD })
    expect(parseMailLink(`https://mail.google.com/mail/u/0/#inbox/${gmailToken(`msg-f:${THREAD}`)}`)).toEqual({ kind: 'gmailMessage', id: THREAD })
  })
  it('reads the older ways Gmail wrote it', () => {
    expect(parseMailLink('https://mail.google.com/mail/u/0/#inbox/19ac3f0e5d2b1a77')).toEqual({ kind: 'gmailThread', id: BigInt('0x19ac3f0e5d2b1a77').toString() })
    expect(parseMailLink('https://mail.google.com/mail/u/0/?ui=2&view=pt&th=19ac3f0e5d2b1a77')).toEqual({ kind: 'gmailThread', id: BigInt('0x19ac3f0e5d2b1a77').toString() })
    expect(parseMailLink(`https://mail.google.com/mail/u/0/?ik=0a1b2c&view=pt&permmsgid=msg-f:${THREAD}`)).toEqual({ kind: 'gmailMessage', id: THREAD })
    expect(parseMailLink(`https://mail.google.com/mail/u/0/?ik=0a1b2c&view=pt&permthid=thread-f:${THREAD}`)).toEqual({ kind: 'gmailThread', id: THREAD })
  })
  it('falls back to the words of a Gmail search link when its last part is no number', () => {
    expect(parseMailLink('https://mail.google.com/mail/u/0/#search/slip+gaji%20mei')).toEqual({ kind: 'words', words: 'slip gaji mei' })
    expect(parseMailLink('https://mail.google.com/mail/u/0/#search/office+closed/notatoken')).toEqual({ kind: 'words', words: 'office closed' })
    // A draft or a sent email is numbered another way, which the mail server does not take.
    expect(parseMailLink(`https://mail.google.com/mail/u/0/#drafts/${gmailToken('thread-a:r-1234567890123456789')}`)).toEqual({ kind: 'unknown' })
  })
  it('finds a Message-ID, pasted or inside a Gmail search', () => {
    expect(parseMailLink('<abc.123@mail.kedai-contoh.example>')).toEqual({ kind: 'messageId', id: '<abc.123@mail.kedai-contoh.example>' })
    expect(parseMailLink('rfc822msgid:abc.123@mail.kedai-contoh.example')).toEqual({ kind: 'messageId', id: '<abc.123@mail.kedai-contoh.example>' })
    expect(parseMailLink('https://mail.google.com/mail/u/0/#search/rfc822msgid%3Aabc.123%40mail.kedai-contoh.example')).toEqual({ kind: 'messageId', id: '<abc.123@mail.kedai-contoh.example>' })
  })
  it('takes the folder and number from a Roundcube link', () => {
    expect(parseMailLink('https://webmail.kedai-contoh.example/roundcube/?_task=mail&_mbox=INBOX.Archive&_uid=412&_action=show'))
      .toEqual({ kind: 'roundcube', host: 'webmail.kedai-contoh.example', folder: 'INBOX.Archive', uid: 412 })
  })
  it('stands a name in for each link to an email, and leaves every other word and link as it was', () => {
    const gmail = `https://mail.google.com/mail/u/0/#search/payslip/${gmailToken(`f:${THREAD}`)}`
    const other = 'https://webmail.kedai-contoh.example/?_task=mail&_mbox=INBOX&_uid=7'
    expect(parseMailLink(gmail)).toEqual({ kind: 'gmailThread', id: THREAD })
    const typed = `${gmail} This is the may 2026 missing payslip add it. See https://kedai.example/terms, and (${other}).`
    const numbers = mailLinkNumbers([typed, `again ${gmail}`])
    expect([...numbers]).toEqual([[gmail, 1], [other, 2]])
    expect(withoutMailLinks(typed, numbers)).toBe('[email link 1] This is the may 2026 missing payslip add it. See https://kedai.example/terms, and ([email link 2]).')
    expect(withoutMailLinks(`${gmail}${other}\n${gmail}`, numbers)).toBe('[email link 1][email link 2]\n[email link 1]')
    expect(linkName(3)).toBe('[email link 3]')
    expect(piecesOf(`a ${other} b`)).toEqual([{ text: 'a ' }, { link: other, mail: true }, { text: ' b' }])
    expect(isMailLink('https://kedai.example/terms')).toBe(false)
    // Any Gmail address is kept from the service, also one that names no email.
    expect(withoutMailLinks('https://mail.google.com/mail/u/0/#inbox', mailLinkNumbers(['https://mail.google.com/mail/u/0/#inbox']))).toBe('[email link 1]')
  })
  it('reads a link through marks nobody sees and a line end, as a phone or an address bar copies it', () => {
    const token = gmailToken(`f:${THREAD}`)
    const pasted = `\uFEFFhttps://mail.google.com/mail/u/0/#search/payslip/${token.slice(0, 12)}\u200B${token.slice(12)}\u200B\r\n`
    expect(onlyMailLinks(pasted)).toBe(true)
    expect(asked(pasted)).toEqual([{ kind: 'gmailThread', id: THREAD }])
    expect(withoutMailLinks(pasted, mailLinkNumbers([pasted]))).toBe('[email link 1]\r\n')
  })
  it('has nothing to go on in any other link', () => {
    expect(parseMailLink('https://mail.google.com/mail/u/0/#inbox')).toEqual({ kind: 'unknown' })
    expect(parseMailLink('https://webmail.kedai-contoh.example/roundcube/?_task=mail&_mbox=INBOX')).toEqual({ kind: 'unknown' })
    expect(parseMailLink('https://lain.example/inbox/42')).toEqual({ kind: 'unknown' })
  })
  it('takes several links pasted together, one to a line or run together, each on its own', () => {
    const one = `https://mail.google.com/mail/u/0/#inbox/${gmailToken(`f:${THREAD}`)}`
    const two = 'https://webmail.kedai-contoh.example/?_task=mail&_mbox=INBOX&_uid=7'
    expect(asked(`${one}\n${two}`).map(l => l.kind)).toEqual(['gmailThread', 'roundcube'])
    expect(asked(`${one} ${two}`).map(l => l.kind)).toEqual(['gmailThread', 'roundcube'])
    expect(asked(`${one}${two}`).map(l => l.kind)).toEqual(['gmailThread', 'roundcube'])
    // Words with a link in them are still words.
    expect(asked(`see ${two}`)).toEqual([{ kind: 'words', words: `see ${two}` }])
    expect(onlyMailLinks(`${one}\n${two}`)).toBe(true)
    expect(onlyMailLinks(`look at ${one}`)).toBe(false)
    expect(onlyMailLinks('https://lain.example/inbox/42')).toBe(false)
    expect(onlyMailLinks('I paid RM 50')).toBe(false)
  })
  it('matches a webmail page to its mail server by who owns the name', () => {
    expect(sameSite('webmail.kedai-contoh.example', 'mail.kedai-contoh.example')).toBe(true)
    expect(sameSite('webmail.kedai.com.my', 'mail.kedai.com.my')).toBe(true)
    expect(sameSite('webmail.lain.com.my', 'mail.kedai.com.my')).toBe(false)
    expect(sameSite('mail.google.com', 'mail.kedai-contoh.example')).toBe(false)
  })
})

describe('a sender to always pick up', () => {
  it('matches the sender, and the subject words when the rule has any', () => {
    const rule = { sender: 'payroll@kedai-contoh.example', words: 'monthly statement' }
    expect(pickMatches(rule, { from: 'Payroll <Payroll@Kedai-Contoh.example>', subject: 'Monthly Statement for July 2026' })).toBe(true)
    expect(pickMatches(rule, { from: 'Payroll <payroll@kedai-contoh.example>', subject: 'Office closed on Friday' })).toBe(false)
    expect(pickMatches(rule, { from: 'Other <other@kedai-contoh.example>', subject: 'Monthly statement' })).toBe(false)
    expect(pickMatches({ sender: 'payroll@kedai-contoh.example', words: null }, { from: 'payroll@kedai-contoh.example', subject: 'Anything' })).toBe(true)
  })
  it('is offered with the words the kept subjects share', () => {
    expect(pickFor('Payroll@Kedai-Contoh.example', known.map(k => k.subject))).toEqual({ sender: 'payroll@kedai-contoh.example', words: 'monthly statement for' })
    expect(pickFor('a@b.example', ['2026 05'])).toEqual({ sender: 'a@b.example', words: null })
  })
})
