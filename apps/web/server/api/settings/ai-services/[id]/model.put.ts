import { z } from 'zod'
import { getDb } from '../../../../../db/client'
import { checkModel } from '../../../../lib/check-model'
import { changeModel } from '../../../../services/ai-services'

export default explainingFailures(async (event) => {
  const { model } = await bodyOf(event, z.object({ model: zModel }))
  await changeModel(getDb(), encryptionKey(), idOf(event), model, service => checkModel(service))
  return { ok: true }
})
