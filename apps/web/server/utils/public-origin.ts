/** Where people open the app, from PUBLIC_URL: an address with nothing after the name. Null when it is unset or anything else. */
export function publicOrigin(env: Record<string, string | undefined> = process.env): string | null {
  const value = env.PUBLIC_URL?.trim() ?? ''
  if (!value || !URL.canParse(value)) return null
  const url = new URL(value)
  const plain = ['http:', 'https:'].includes(url.protocol) && url.pathname === '/' && !url.search && !url.hash && !url.username && !url.password
  return plain ? url.origin : null
}
