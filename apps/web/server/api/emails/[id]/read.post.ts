import { getDb } from '../../../../db/client'
import { askWith } from '../../../lib/ask-model'
import { todayInMalaysia } from '../../../services/common'
import { readKept } from '../../../services/mailboxes'

export default defineEventHandler(async event =>
  readKept(getDb(), vault(), idOf(event), askWith(await requireReader()), todayInMalaysia()))
