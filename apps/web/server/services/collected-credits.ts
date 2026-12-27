import { and, eq, inArray } from 'drizzle-orm'
import type { Db } from '../../db/client'
import { mailFinds, mailRelooks } from '../../db/schema'
import { decryptText } from '../utils/encryption'

/**
 * For one release the mailbox checks collected notices of money received by themselves, and most of that money is not income.
 * This takes what they collected and nobody has decided about off the list of emails, once. A notice someone kept or set aside,
 * its document in Records and a transfer already sorted are not touched, and no sender is skipped because of it.
 *
 * What an email was found as is inside its encrypted summary, so this cannot be a migration. The re-checks queued when the
 * collecting began are how it knows it has not run yet: they are cancelled in the same step, so running it again changes nothing
 * and a notice someone looks up on purpose later stays on the list.
 */
export async function dropCollectedCredits(db: Db, secret: string): Promise<number> {
  return db.transaction(async (tx) => {
    if (!(await tx.select({ year: mailRelooks.year }).from(mailRelooks).limit(1)).length) return 0
    const waiting = await tx.select({ id: mailFinds.id, content: mailFinds.content }).from(mailFinds).where(eq(mailFinds.status, 'waiting'))
    // A summary that cannot be opened stops everything, so a wrong key removes nothing and it is tried at the next start.
    const credits = waiting.filter(f => f.content !== null && (JSON.parse(decryptText(f.content, secret)) as { what?: string }).what === 'credit').map(f => f.id)
    if (credits.length) await tx.delete(mailFinds).where(and(inArray(mailFinds.id, credits), eq(mailFinds.status, 'waiting')))
    await tx.delete(mailRelooks)
    return credits.length
  })
}
