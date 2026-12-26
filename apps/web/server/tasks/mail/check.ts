import { getDb } from '../../../db/client'
import { mailboxesToCheck } from '../../services/mailboxes'

export default defineTask({
  meta: { name: 'mail:check', description: 'Look for tax-related email in the connected mailboxes' },
  run: () => withSafeErrors(async () => {
    let found = 0
    const problems: string[] = []
    for (const id of await mailboxesToCheck(getDb())) {
      // One broken mailbox must not stop the others.
      const checked = await withSafeErrors(() => checkMail(id)).catch(() => ({ found: 0, problem: 'failed' as const }))
      found += checked?.found ?? 0
      if (checked?.problem) problems.push(checked.problem)
    }
    await withSafeErrors(readKeptMail).catch(() => problems.push('reading'))
    if (found || problems.length) console.info(`mail: found ${found}, problems ${problems.join(', ') || 'none'}`)
    return { result: { found, problems } }
  }),
})
