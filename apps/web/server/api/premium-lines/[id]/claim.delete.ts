import { getDb } from '../../../../db/client'
import { removeLineClaim } from '../../../services/statements'

/** Removes the claim of one line of a premium statement, and hands it back so that it can be undone. */
export default defineEventHandler(async event => ({ taken: await removeLineClaim(getDb(), idOf(event)) }))
