import { GOOGLE_TICKET_TTL_S, startGoogleSignIn } from '../../../services/google-sign-in'
import { GOOGLE_START_PATH, signInConfig } from '../../../utils/sign-in-config'

export default defineEventHandler((event) => {
  const { google } = signInConfig()
  if (google.state !== 'on') return sendRedirect(event, '/login?problem=google-off')
  const { url, cookie } = startGoogleSignIn(google, getQuery(event).redirect)
  setTicket(event, 'google_signin', cookie, GOOGLE_START_PATH, GOOGLE_TICKET_TTL_S)
  return sendRedirect(event, url)
})
