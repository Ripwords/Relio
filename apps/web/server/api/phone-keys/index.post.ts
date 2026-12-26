import { z } from 'zod'
import { getDb } from '../../../db/client'
import { addPhoneKey } from '../../services/phone-keys'

const Body = z.object({ personId: zId })

export default defineEventHandler(async event => ({ key: await addPhoneKey(getDb(), (await bodyOf(event, Body)).personId) }))
