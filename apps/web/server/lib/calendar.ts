/** One all-day calendar event, with a reminder at 9 in the morning two weeks before. */
export function calendarEvent({ id, title, details, date, stamp }: { id: string, title: string, details: string, date: string, stamp: Date }): string {
  const compact = (iso: string): string => iso.replaceAll(/[-:]|\.\d+/g, '')
  const text = (value: string): string => value.replaceAll(/[\\;,]/g, c => `\\${c}`).replaceAll(/\r?\n/g, '\\n')
  const after = new Date(`${date}T00:00:00Z`)
  after.setUTCDate(after.getUTCDate() + 1)
  return [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Relio//Relio//EN', 'BEGIN:VEVENT',
    `UID:${id}@relio`, `DTSTAMP:${compact(stamp.toISOString())}`,
    `DTSTART;VALUE=DATE:${compact(date)}`, `DTEND;VALUE=DATE:${compact(after.toISOString().slice(0, 10))}`,
    `SUMMARY:${text(title)}`, `DESCRIPTION:${text(details)}`, 'TRANSP:TRANSPARENT',
    'BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${text(title)}`, 'TRIGGER:-P13DT15H', 'END:VALARM',
    'END:VEVENT', 'END:VCALENDAR', '',
  ].join('\r\n')
}
