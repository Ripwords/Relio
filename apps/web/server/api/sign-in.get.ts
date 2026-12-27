import { getDb } from '../../db/client'
import { signInStatus } from '../services/sign-in'
import { signInConfig } from '../utils/sign-in-config'

export default defineEventHandler(event => signInStatus(getDb(), signInConfig(), sessionOf(event)))
