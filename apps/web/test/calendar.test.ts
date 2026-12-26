import { expect, it } from 'vitest'
import { calendarEvent } from '../server/lib/calendar'

it('writes one all-day event that calendars can read', () => {
  const lines = calendarEvent({ id: 'file-2026-a', title: 'File Form BE for Aina, 2026', details: 'Pay; then file\nhere', date: '2027-04-30', stamp: new Date('2026-12-26T02:00:00.123Z') }).split('\r\n')
  expect(lines).toContain('DTSTAMP:20261226T020000Z')
  expect(lines).toContain('DTSTART;VALUE=DATE:20270430')
  expect(lines).toContain('DTEND;VALUE=DATE:20270501')
  expect(lines).toContain('SUMMARY:File Form BE for Aina\\, 2026')
  expect(lines).toContain('DESCRIPTION:Pay\\; then file\\nhere')
  expect(lines.filter(l => l.startsWith('BEGIN:VEVENT'))).toHaveLength(1)
})
