import { verifySession } from '../utils/session'

const PUBLIC_PATHS = new Set(['/login', '/api/login', '/api/health', '/favicon.svg'])

export default defineEventHandler((event) => {
  const path = event.path.split('?')[0] ?? ''
  // Built scripts and styles, and the icon server, carry nothing private.
  if (PUBLIC_PATHS.has(path) || path.startsWith('/_nuxt/') || path.startsWith('/api/_nuxt_icon/')) return
  const token = getCookie(event, 'session')
  if (token && verifySession(token, useRuntimeConfig(event).sessionSecret)) return
  if (path.startsWith('/api/')) throw createError({ statusCode: 401, statusMessage: 'Sign in first' })
  return sendRedirect(event, path === '/' ? '/login' : `/login?redirect=${encodeURIComponent(event.path)}`)
})
