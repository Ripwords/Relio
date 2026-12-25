import { getDb } from '../../../../db/client'
import { askWith } from '../../../lib/ask-model'
import { todayInMalaysia } from '../../../services/common'
import { readWithProvider } from '../../../services/reading'

export default explainingFailures(async event =>
  readWithProvider(getDb(), vault(), idOf(event), askWith(await requireReader()), todayInMalaysia()))
