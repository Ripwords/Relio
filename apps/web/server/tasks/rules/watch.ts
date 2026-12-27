import { getDb } from '../../../db/client'
import { queueWatch } from '../../services/rule-watch'
import { jobs } from '../../utils/jobs'

export default defineTask({
  meta: { name: 'rules:watch', description: 'Look for income tax news on mof.gov.my and hasil.gov.my' },
  run: () => withSafeErrors(async () => {
    await queueWatch(getDb(), jobs())
    return { result: {} }
  }),
})
