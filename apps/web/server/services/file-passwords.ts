import { asc, eq } from 'drizzle-orm'
import type { Db } from '../../db/client'
import { filePasswords } from '../../db/schema'
import { decryptText, encryptText } from '../utils/encryption'

export async function passwordsFor(db: Db, secret: string, personId: string): Promise<string[]> {
  const rows = await db.select().from(filePasswords).where(eq(filePasswords.personId, personId)).orderBy(asc(filePasswords.createdAt))
  return rows.map(r => decryptText(r.encryptedPassword, secret))
}

/** Only for a password that has just opened a file, so the list never fills with typing mistakes. */
export async function rememberPassword(db: Db, secret: string, personId: string, password: string): Promise<void> {
  if ((await passwordsFor(db, secret, personId)).includes(password)) return
  await db.insert(filePasswords).values({ personId, encryptedPassword: encryptText(password, secret) })
}
