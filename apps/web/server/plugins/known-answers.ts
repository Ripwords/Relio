import { getDb } from '../../db/client'
import { describeError } from '../utils/describe-error'
import { stampKnownAnswers } from '../services/claims'

/** Fills in, once, what older answers were chosen from. A failure here never keeps the server from starting: such answers are simply asked again. */
export default defineNitroPlugin(() => {
  try {
    stampKnownAnswers(getDb()).catch(error => console.error(`[claims] earlier answers were not recorded\n${describeError(error)}`))
  }
  catch (error) {
    console.error(`[claims] earlier answers were not recorded\n${describeError(error)}`)
  }
})
