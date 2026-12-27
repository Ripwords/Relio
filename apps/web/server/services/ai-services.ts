import { asc, eq } from 'drizzle-orm'
import type { Db } from '../../db/client'
import { aiServices } from '../../db/schema'
import { addressProblem, aiServiceName, type AiServiceKind } from '../../shared/ai-services'
import type { ServiceModel } from '../lib/ai-service'
import { decryptText, encryptText } from '../utils/encryption'
import { found, refuse } from './common'

type Row = typeof aiServices.$inferSelect
type CheckModel = (service: ServiceModel) => Promise<{ readsPhotos: boolean }>
type ListModels = (service: ServiceModel) => Promise<string[]>
export interface NewService { kind: AiServiceKind, address: string | null, key: string, model: string }

const opened = ({ kind, address, encryptedKey, model, readsPhotos }: Row, secret: string): ServiceModel =>
  ({ kind, address, key: decryptText(encryptedKey, secret), model, readsPhotos })

/** Everything but the key, of which only the last four characters are shown. */
export async function listServices(db: Db) {
  const rows = await db.select().from(aiServices).orderBy(asc(aiServices.createdAt), asc(aiServices.id))
  return rows.map(({ id, kind, address, keyEnding, model, readsPhotos, inUse }) =>
    ({ id, kind, name: aiServiceName(kind, address), keyEnding, model, readsPhotos, inUse }))
}

export async function serviceInUse(db: Db, secret: string): Promise<ServiceModel | null> {
  const [row] = await db.select().from(aiServices).where(eq(aiServices.inUse, true))
  return row ? opened(row, secret) : null
}

/** One saved service, to read with instead of the one in use. */
export const serviceById = async (db: Db, secret: string, id: string): Promise<ServiceModel> => opened(await rowOf(db, id), secret)

const rowOf = async (db: Db, id: string): Promise<Row> =>
  found((await db.select().from(aiServices).where(eq(aiServices.id, id)))[0], 'AI service')

/** The address a new service will be called at. A service the app knows always uses its own. */
export function checkedAddress({ kind, address }: Pick<NewService, 'kind' | 'address'>): string | null {
  if (kind !== 'other') return null
  const problem = addressProblem(address ?? '')
  if (problem) throw refuse(problem)
  return address
}

export async function addService(db: Db, secret: string, input: NewService, check: CheckModel): Promise<void> {
  const { kind, key, model } = input
  const address = checkedAddress(input)
  const { readsPhotos } = await check({ kind, address, key, model, readsPhotos: true })
  await db.transaction(async (tx) => {
    await tx.update(aiServices).set({ inUse: false })
    await tx.insert(aiServices).values({ kind, address, encryptedKey: encryptText(key, secret), keyEnding: key.slice(-4), model, readsPhotos, inUse: true })
  })
}

export async function changeModel(db: Db, secret: string, id: string, model: string, check: CheckModel): Promise<void> {
  const { readsPhotos } = await check({ ...opened(await rowOf(db, id), secret), model })
  await db.update(aiServices).set({ model, readsPhotos }).where(eq(aiServices.id, id))
}

export const modelsOf = async (db: Db, secret: string, id: string, list: ListModels): Promise<string[]> =>
  list(opened(await rowOf(db, id), secret))

/** Null turns reading off and keeps every saved service. */
export async function useService(db: Db, id: string | null): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.update(aiServices).set({ inUse: false })
    if (id !== null) found((await tx.update(aiServices).set({ inUse: true }).where(eq(aiServices.id, id)).returning({ id: aiServices.id }))[0], 'AI service')
  })
}

export async function removeService(db: Db, id: string): Promise<void> {
  await db.delete(aiServices).where(eq(aiServices.id, id))
}
