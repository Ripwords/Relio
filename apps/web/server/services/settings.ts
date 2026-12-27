import { eq } from 'drizzle-orm'
import type { Db } from '../../db/client'
import { settings } from '../../db/schema'
import type { Tx } from './common'

export async function getSetting(db: Tx, key: string): Promise<string | null> {
  return (await db.select().from(settings).where(eq(settings.key, key)))[0]?.value ?? null
}

export async function setSetting(db: Db, key: string, value: string | null): Promise<void> {
  if (value === null) await db.delete(settings).where(eq(settings.key, key))
  else await db.insert(settings).values({ key, value }).onConflictDoUpdate({ target: settings.key, set: { value } })
}
