/** False when a browser says a change was sent by another site, including another port on this machine. */
export function sameSite(headers: Record<string, string | string[] | undefined>): boolean {
  const site = headers['sec-fetch-site']
  if (site !== undefined) return site === 'same-origin' || site === 'none'
  const { origin } = headers
  if (origin === undefined) return true
  if (typeof origin !== 'string' || !URL.canParse(origin)) return false
  const { host } = new URL(origin)
  return host === headers.host || host === headers['x-forwarded-host']
}
