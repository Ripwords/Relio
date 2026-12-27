import { setTimeout as wait } from 'node:timers/promises'
import { getDb } from '../../../db/client'
import { watchLaw } from '../../services/rule-law'
import { getPage, watchLhdn, watchRules } from '../../services/rule-updates'

export default defineTask({
  meta: { name: 'rules:watch', description: 'Look for income tax news on mof.gov.my and hasil.gov.my' },
  run: () => withSafeErrors(async () => {
    // LHDN's two pages are on one site, so they are read one after the other.
    const hasil = async () => ({ lhdn: await watchLhdn(getDb(), getPage, wait), law: await watchLaw(getDb(), getPage, wait) })
    const [ministry, { lhdn, law }] = await Promise.all([watchRules(getDb(), getPage, wait), hasil()])
    console.info(`rules: ministry ${ministry.state}, new pages ${ministry.added}; LHDN ${lhdn.state}, changes ${lhdn.added}; Acts ${law.state}, held ${law.added}, now law ${law.became.join(', ') || 'none'}`)
    return { result: { ministry, lhdn, law } }
  }),
})
