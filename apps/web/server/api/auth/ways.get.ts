import { getDb } from '../../../db/client'
import { waysIn } from '../../services/sign-in'
import { signInConfig } from '../../utils/sign-in-config'

/** For the sign-in page, so it offers only what this install has. With nothing set up, no database is asked. */
export default defineEventHandler(async () => {
  const config = signInConfig()
  if (config.google.state !== 'on' && config.passkeys.state !== 'on') return { google: null, passkeys: null }
  return waysIn(getDb(), config)
})
