import { z } from 'zod'
import { getDb } from '../../../db/client'
import { addFilePassword } from '../../services/file-passwords'

const Body = z.object({ personId: zId, password: zFilePassword })

export default defineEventHandler(async (event) => {
  const { personId, password } = await bodyOf(event, Body)
  return { added: await addFilePassword(getDb(), encryptionKey(), personId, password) }
})
