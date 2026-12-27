/** Only a page on this site is a safe place to go after sign-in. The browser's own parser decides, because it drops tabs and turns \ into /. */
export function safeRedirect(target: unknown, origin: string): string {
  const home = `${origin}/`
  if (typeof target !== 'string' || !target.startsWith('/') || !URL.canParse(target, origin)) return home
  const url = new URL(target, origin)
  return url.origin === origin && url.pathname !== '/login' ? url.href : home
}
