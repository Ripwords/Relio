import { getDb } from '../../../db/client'
import { listFilePasswords } from '../../services/file-passwords'

export default defineEventHandler(() => listFilePasswords(getDb()))
