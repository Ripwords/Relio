import { getDb } from '../../db/client'
import { judgeMailWith } from '../lib/judge-mail'
import { withMail } from '../lib/mail'
import { serviceInUse } from '../services/ai-services'
import { todayInMalaysia } from '../services/common'
import { checkMailbox } from '../services/mailboxes'

export async function checkMail(id: string): ReturnType<typeof checkMailbox> {
  const service = await serviceInUse(getDb(), encryptionKey())
  return checkMailbox(getDb(), encryptionKey(), id, { withMail, judge: service && judgeMailWith(service), today: todayInMalaysia() })
}

/** A first check can take minutes, so nobody waits for it. The mailbox says when it is done. */
export function checkMailSoon(id: string): void {
  withSafeErrors(() => checkMail(id)).catch(error => console.error('mail: check failed', error instanceof Error ? error.stack : ''))
}
