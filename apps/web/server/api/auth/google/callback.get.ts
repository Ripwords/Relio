import { finishGoogleSignIn } from '../../../services/google-sign-in'
import { attempt, attempts } from '../../../utils/sign-in'
import { GOOGLE_START_PATH, signInConfig } from '../../../utils/sign-in-config'

/** Where Google sends the browser back. Every way this can fail ends on the sign-in page with one plain line. */
export default defineEventHandler(async (event) => {
  const { google } = signInConfig()
  if (google.state !== 'on') return sendRedirect(event, '/login?problem=google-off')
  const cookie = getCookie(event, 'google_signin')
  deleteCookie(event, 'google_signin', { path: GOOGLE_START_PATH })
  const result = await attempt(attempts, visitor(event), () => finishGoogleSignIn({ config: google, query: getQuery(event), cookie }))
  if (!result.ok) return sendRedirect(event, `/login?problem=${result.problem}`)
  startSession(event, { how: 'google', who: result.email })
  return sendRedirect(event, result.returnTo)
})
