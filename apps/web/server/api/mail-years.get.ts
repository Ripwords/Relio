import { getDb } from '../../db/client'
import { todayInMalaysia } from '../services/common'
import { earlierMail } from '../services/mailboxes'

export default defineEventHandler(() => earlierMail(getDb(), todayInMalaysia()))
