import { eq } from 'drizzle-orm'
import type { Db } from '../../db/client'
import { settings } from '../../db/schema'
import { decryptText, encryptText } from '../utils/encryption'

export async function getSetting(db: Db, key: string): Promise<string | null> {
  return (await db.select().from(settings).where(eq(settings.key, key)))[0]?.value ?? null
}

export async function setSetting(db: Db, key: string, value: string | null): Promise<void> {
  if (value === null) await db.delete(settings).where(eq(settings.key, key))
  else await db.insert(settings).values({ key, value }).onConflictDoUpdate({ target: settings.key, set: { value } })
}

const PROVIDER_KEY = 'providerKey'

export async function providerKey(db: Db, secret: string): Promise<string | null> {
  const stored = await getSetting(db, PROVIDER_KEY)
  return stored === null ? null : decryptText(stored, secret)
}

export const setProviderKey = (db: Db, key: string | null, secret: string): Promise<void> =>
  setSetting(db, PROVIDER_KEY, key === null ? null : encryptText(key, secret))
