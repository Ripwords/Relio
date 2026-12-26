import { getDb } from '../../../../db/client'
import { found } from '../../../services/common'
import { findDocument } from '../../../services/documents'

/** One document, whoever's it is and whatever year or bin it is in, so a link to it can be followed from anywhere. */
export default defineEventHandler(async event => found(await findDocument(getDb(), idOf(event)) ?? undefined, 'document'))
