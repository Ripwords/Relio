import { getDb } from '../../../db/client'
import { listPhoneKeys } from '../../services/phone-keys'

export default defineEventHandler(() => listPhoneKeys(getDb()))
