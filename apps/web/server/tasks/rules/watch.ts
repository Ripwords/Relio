import { setTimeout as wait } from 'node:timers/promises'
import { getDb } from '../../../db/client'
import { getPage, watchLhdn, watchRules } from '../../services/rule-updates'

export default defineTask({
  meta: { name: 'rules:watch', description: 'Look for income tax news on mof.gov.my and hasil.gov.my' },
  run: () => withSafeErrors(async () => {
    const [ministry, lhdn] = await Promise.all([watchRules(getDb(), getPage, wait), watchLhdn(getDb(), getPage, wait)])
    console.info(`rules: ministry ${ministry.state}, new pages ${ministry.added}; LHDN ${lhdn.state}, changes ${lhdn.added}`)
    return { result: { ministry, lhdn } }
  }),
})
