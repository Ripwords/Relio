import { getDb } from '../../db/client'
import { todayInMalaysia } from '../services/common'
import { listPeople } from '../services/people'
import { defaultYear, yearsFor } from '../services/year'

export default defineEventHandler(async () => {
  const db = getDb()
  const today = todayInMalaysia()
  const everyone = await listPeople(db)
  const taxpayers = []
  for (const { id, name, birthDate, gender, spouseId, marriedSince } of everyone.filter(p => p.role === 'taxpayer')) {
    taxpayers.push({
      id, name, birthDate, gender, spouseId, marriedSince,
      years: await yearsFor(db, id, today), openYear: await defaultYear(db, id, today),
    })
  }
  return { today, taxpayers, children: everyone.filter(p => p.role === 'child').map(({ id, name, birthDate }) => ({ id, name, birthDate })) }
})
