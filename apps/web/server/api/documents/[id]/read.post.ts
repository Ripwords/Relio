import { z } from 'zod'
import { getDb } from '../../../../db/client'
import { askWith } from '../../../lib/ask-model'
import { todayInMalaysia } from '../../../services/common'
import { readWithProvider } from '../../../services/reading'

/** `serviceId` reads with a saved service other than the one in use, such as one that can read a scan. */
const Body = z.object({ serviceId: zId }).partial()

export default explainingFailures(async (event) => {
  const { serviceId } = await readBody(event) ? await bodyOf(event, Body) : {}
  return readWithProvider(getDb(), vault(), idOf(event), askWith(await requireReader(serviceId)), todayInMalaysia())
})
