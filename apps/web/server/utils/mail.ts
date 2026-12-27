import { getDb } from '../../db/client'
import { askWith } from '../lib/ask-model'
import { judgeMailWith } from '../lib/judge-mail'
import { withMail } from '../lib/mail'
import { serviceInUse } from '../services/ai-services'
import { todayInMalaysia } from '../services/common'
import { checkMailbox, keptToRead, readKept } from '../services/mailboxes'

export async function checkMail(id: string): ReturnType<typeof checkMailbox> {
  const service = await serviceInUse(getDb(), encryptionKey())
  return checkMailbox(getDb(), encryptionKey(), id, { withMail, judge: service && judgeMailWith(service), today: todayInMalaysia() })
}

/** Finishes what a page left behind when it was closed right after keeping emails. */
export async function readKeptMail(): Promise<void> {
  const service = await serviceInUse(getDb(), encryptionKey())
  if (!service) return
  for (const id of await keptToRead(getDb(), new Date())) await readKept(getDb(), vault(), id, askWith(service), todayInMalaysia())
}

/** A first check can take minutes, so nobody waits for it. The mailbox says when it is done. */
export function checkMailSoon(id: string): void {
  withSafeErrors(() => checkMail(id)).catch(error => console.error('mail: check failed', error instanceof Error ? error.stack : ''))
}

/** One mailbox after another, as the hourly check does, so that an AI service is not asked by all of them at once. */
export function checkMailsSoon(ids: string[]): void {
  void (async () => {
    for (const id of ids) await withSafeErrors(() => checkMail(id)).catch(error => console.error('mail: check failed', error instanceof Error ? error.stack : ''))
  })()
}
