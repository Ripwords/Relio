import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { z } from 'zod'

/**
 * Signed tickets that open once: the state of a Google sign-in, or a passkey challenge, held in a cookie.
 * The key lives only in this process, so nothing made before a restart opens after it, and no ticket fits another kind.
 */
export function oneTime<T extends z.ZodTypeAny>(schema: T, ttlS: number) {
  const key = randomBytes(32)
  const used = new Map<string, number>()
  const Envelope = z.object({ id: z.string(), exp: z.number(), data: schema })
  const sign = (body: string): Buffer => createHmac('sha256', key).update(body).digest()

  return {
    seal(data: z.input<T>, now = Date.now()): string {
      const body = Buffer.from(JSON.stringify({ id: randomBytes(16).toString('base64url'), exp: now + ttlS * 1000, data })).toString('base64url')
      return `${body}.${sign(body).toString('base64url')}`
    },
    /** The contents, or null for a ticket that is changed, late or already opened. */
    open(ticket: string | undefined, now = Date.now()): z.output<T> | null {
      const [body, signature] = (ticket ?? '').split('.')
      if (!body || !signature) return null
      const [given, expected] = [Buffer.from(signature, 'base64url'), sign(body)]
      if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null
      const envelope = Envelope.safeParse(JSON.parse(Buffer.from(body, 'base64url').toString('utf8')))
      if (!envelope.success || envelope.data.exp <= now || used.has(envelope.data.id)) return null
      for (const [id, exp] of used) if (exp <= now) used.delete(id)
      used.set(envelope.data.id, envelope.data.exp)
      return envelope.data.data
    },
  }
}
