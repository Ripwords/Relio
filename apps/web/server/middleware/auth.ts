import { getDb } from '../../db/client'
import { sessionStands } from '../services/sign-in'
import { sameSite } from '../utils/same-site'
import { signInConfig } from '../utils/sign-in-config'
import { verifySession } from '../utils/session'

const PUBLIC_PATHS = new Set(['/login', '/api/login', '/api/auth/ways', '/api/auth/google', '/api/auth/google/callback', '/api/auth/passkey/options', '/api/auth/passkey/verify', '/api/health', '/favicon.svg', '/apple-touch-icon.png', '/icon-192.png', '/icon-512.png', '/icon-maskable-192.png', '/icon-maskable-512.png', '/manifest.webmanifest'])
const PHONE_LINK = new Set(['GET /phone', 'POST /api/from-phone', 'POST /api/from-phone/check'])

export default defineEventHandler(async (event) => {
  if (!['GET', 'HEAD'].includes(event.method) && !sameSite(event.node.req.headers)) throw createError({ statusCode: 403, statusMessage: 'This request came from another site.' })
  const path = event.path.split('?')[0] ?? ''
  // Built scripts and styles, and the icon server, carry nothing private.
  if (PUBLIC_PATHS.has(path) || path.startsWith('/_nuxt/') || path.startsWith('/api/_nuxt_icon/')) return
  // Takes a phone's own key instead of a session, and checks it there.
  if (path === '/api/phone' && event.method === 'POST') return
  // The page a phone opens from a code on the screen holds nothing. What it sends carries a short-lived link, checked there.
  if (PHONE_LINK.has(`${event.method} ${path}`)) return
  const token = getCookie(event, 'session')
  const session = token ? verifySession(token, sessionKey()) : null
  // A session made with Google or a passkey lasts only while that address or passkey is still allowed.
  if (session && (session.how === 'password' || await sessionStands(getDb(), signInConfig(), session))) {
    event.context.session = session
    return
  }
  if (path.startsWith('/api/')) throw createError({ statusCode: 401, statusMessage: 'Sign in first' })
  // The files cannot wait for a sign-in, so the page says to share them again.
  if (path === '/share' && event.method === 'POST') return sendRedirect(event, '/login?shared=1', 303)
  return sendRedirect(event, path === '/' ? '/login' : `/login?redirect=${encodeURIComponent(event.path)}`)
})
