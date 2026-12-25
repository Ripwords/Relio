import { setTimeout as wait } from 'node:timers/promises'
import { getDb } from '../../../db/client'
import { getPage, watchRules } from '../../services/rule-updates'

export default defineTask({
  meta: { name: 'rules:watch', description: 'Look for new income tax pages on mof.gov.my' },
  run: () => withSafeErrors(async () => {
    const result = await watchRules(getDb(), getPage, wait)
    console.info(`rules: check ${result.state}, new pages ${result.added}`)
    return { result }
  }),
})
