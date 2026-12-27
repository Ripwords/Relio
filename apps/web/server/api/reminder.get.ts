import { getDb } from '../../db/client'
import { formWords } from '../../shared/side-work'
import { calendarEvent } from '../lib/calendar'
import { todayInMalaysia } from '../services/common'
import { yearView } from '../services/year'

export default defineEventHandler(async (event) => {
  const { person, year } = queryOf(event, zPersonYearQuery)
  const view = await yearView(getDb(), person, year, todayInMalaysia())
  setHeader(event, 'Content-Type', 'text/calendar; charset=utf-8')
  setHeader(event, 'Content-Disposition', `attachment; filename="tax-${year}.ics"`)
  return calendarEvent({
    id: `file-${year}-${person}`, date: view.due, stamp: new Date(),
    title: `File ${formWords(view)} for ${year}: ${view.person.name}`,
    details: `Last day to file and to pay any tax left for ${year}.`,
  })
})
