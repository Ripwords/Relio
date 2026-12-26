import { createHash, randomBytes } from 'node:crypto'
import { asc, eq } from 'drizzle-orm'
import type { Db } from '../../db/client'
import { phoneKeys } from '../../db/schema'
import { found, todayInMalaysia } from './common'
import { getTaxpayer } from './people'

const FORMAT = /^[\w-]{43}$/
const hashOf = (key: string): string => createHash('sha256').update(key).digest('hex')

export interface PhoneKey { id: string, personId: string, madeOn: string, lastUsedOn: string | null }

export async function listPhoneKeys(db: Db): Promise<PhoneKey[]> {
  const rows = await db.select().from(phoneKeys).orderBy(asc(phoneKeys.createdAt), asc(phoneKeys.id))
  return rows.map(r => ({ id: r.id, personId: r.personId, madeOn: todayInMalaysia(r.createdAt), lastUsedOn: r.lastUsedAt && todayInMalaysia(r.lastUsedAt) }))
}

/** The only time the key can be seen. */
export async function addPhoneKey(db: Db, personId: string): Promise<string> {
  await getTaxpayer(db, personId)
  const key = randomBytes(32).toString('base64url')
  await db.insert(phoneKeys).values({ personId, sha256: hashOf(key) })
  return key
}

export async function removePhoneKey(db: Db, id: string): Promise<void> {
  const [row] = await db.delete(phoneKeys).where(eq(phoneKeys.id, id)).returning({ id: phoneKeys.id })
  found(row, 'key')
}

/** Whose documents this key may add to, or null for a key that does not work. */
export async function usePhoneKey(db: Db, key: string): Promise<string | null> {
  if (!FORMAT.test(key)) return null
  const [row] = await db.update(phoneKeys).set({ lastUsedAt: new Date() }).where(eq(phoneKeys.sha256, hashOf(key))).returning({ personId: phoneKeys.personId })
  return row?.personId ?? null
}
