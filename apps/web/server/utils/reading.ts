import type { H3Event } from 'h3'
import { getDb } from '../../db/client'
import { ReadingFailed, type ServiceModel } from '../lib/ai-service'
import { serviceById, serviceInUse } from '../services/ai-services'

/** The AI service to read with: the one in use, or a saved one the person chose for this reading. Reading is off until someone adds one. */
export async function requireReader(id?: string): Promise<ServiceModel> {
  const service = id ? await serviceById(getDb(), encryptionKey(), id) : await serviceInUse(getDb(), encryptionKey())
  if (!service) throw createError({ statusCode: 409, statusMessage: 'AI reading is off. Turn it on in Settings.' })
  return service
}

/** Shows why an AI service failed, as written for the person using the app. */
export const explainingFailures = <T>(handler: (event: H3Event) => Promise<T>) => defineEventHandler(async (event): Promise<T> => {
  try { return await handler(event) }
  catch (error) {
    if (error instanceof ReadingFailed) throw createError({ statusCode: 502, statusMessage: error.message })
    throw error
  }
})
