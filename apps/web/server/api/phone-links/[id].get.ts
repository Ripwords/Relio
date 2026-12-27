import { getDb } from '../../../db/client'
import { watchPhoneLink } from '../../services/phone-links'

export default defineEventHandler(event => watchPhoneLink(getDb(), idOf(event)))
