import { getDb } from '../../../../db/client'
import { checkModel } from '../../../lib/check-model'
import { addService } from '../../../services/ai-services'

/** Reads a made-up receipt with the model, then saves it and turns it on. */
export default explainingFailures(async (event) => {
  await addService(getDb(), encryptionKey(), await bodyOf(event, zAiAccount.extend({ model: zModel })), service => checkModel(service))
  return { ok: true }
})
