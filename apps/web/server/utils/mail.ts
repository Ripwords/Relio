import { eq } from 'drizzle-orm'
import { getDb } from '../../db/client'
import { mailboxes } from '../../db/schema'
import { isActive, type JobView } from '../../shared/jobs'
import { askWith } from '../lib/ask-model'
import { judgeMailWith } from '../lib/judge-mail'
import { withMail } from '../lib/mail'
import { serviceInUse } from '../services/ai-services'
import { found, todayInMalaysia } from '../services/common'
import type { CheckInput } from '../services/job-kinds'
import { checkMailbox, keptToRead, readKept } from '../services/mailboxes'

export async function checkMail(id: string): ReturnType<typeof checkMailbox> {
  const service = await serviceInUse(getDb(), encryptionKey())
  return checkMailbox(getDb(), encryptionKey(), id, { withMail, judge: service && judgeMailWith(service), today: todayInMalaysia() })
}

/** Finishes what a page left behind when it was closed right after keeping emails. */
export async function readKeptMail(): Promise<void> {
  const service = await serviceInUse(getDb(), encryptionKey())
  if (!service) return
  // A keeping that is under way reads its own emails, and says how many claims that made.
  if ((await jobs().list()).some(j => isActive(j) && (j.kind === 'keep-emails' || j.kind === 'keep-found'))) return
  for (const id of await keptToRead(getDb(), new Date())) await readKept(getDb(), vault(), id, askWith(service), todayInMalaysia())
}

/** Starts a check of one mailbox as a job, so that it goes on whoever is watching, and shows how far it is. */
export async function checkMailSoon(id: string): Promise<JobView> {
  const [box] = await getDb().select({ personId: mailboxes.personId, address: mailboxes.address }).from(mailboxes).where(eq(mailboxes.id, id))
  const { personId, address } = found(box, 'mailbox')
  const input: CheckInput = { mailboxId: id, address }
  return jobs().add('check-mail', personId, input)
}
