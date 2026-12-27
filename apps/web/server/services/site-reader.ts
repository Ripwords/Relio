import { z } from 'zod'
import { CLIENT_NAME, robotsAllow } from '../lib/official-pages'

const PAUSE_MS = 5_000
const MAX_REDIRECTS = 3
const MAX_PAGE = 5_000_000

/** How a weekly look at a site ended. `failed` covers a page that can no longer be made sense of. */
export const stateSchema = z.enum(['ok', 'refused', 'failed'])
export type WatchState = z.infer<typeof stateSchema>

/** `bytes` is for a file that is not text. Without it, the text is the file. */
export interface Page { status: number, location: string | null, text: string, bytes?: Uint8Array }
export type GetPage = (url: string) => Promise<Page>
export type Wait = (ms: number) => Promise<unknown>

export class TooLarge extends Error {}

export const getPage: GetPage = async (url) => {
  const response = await fetch(url, { redirect: 'manual', headers: { 'user-agent': `${CLIENT_NAME}/1.0` }, signal: AbortSignal.timeout(20_000) })
  if (REFUSALS.has(response.status)) throw new Refused()
  const parts: Uint8Array[] = []
  let size = 0
  const reader = response.body?.getReader()
  for (let part = await reader?.read(); part && !part.done; part = await reader?.read()) {
    size += part.value.byteLength
    if (size > MAX_PAGE) {
      await reader?.cancel()
      throw new TooLarge('page too large')
    }
    parts.push(part.value)
  }
  const bytes = Buffer.concat(parts)
  return { status: response.status, location: response.headers.get('location'), text: bytes.toString('utf8'), bytes }
}

class Refused extends Error {}
const REFUSALS = new Set([401, 403, 429, 451])

export interface Reply { status: number, text: string, bytes: Uint8Array, url: string }

/** Reads pages of one site slowly, and only those its robots.txt leaves open. */
export async function openSite(host: string, get: GetPage, wait: Wait): Promise<(path: string) => Promise<Reply>> {
  let stopped = false
  function stop(): never {
    stopped = true
    throw new Refused()
  }
  const visit = async (url: string): Promise<Page> => {
    const page = await get(url).catch((error) => {
      if (error instanceof Refused) stop()
      throw error
    })
    if (REFUSALS.has(page.status)) stop()
    return page
  }
  const robots = await visit(`${host}/robots.txt`)
  // No robots.txt means no limits. A server error means we do not know, so nothing is read.
  if (robots.status !== 200 && robots.status !== 404) throw new Error('robots.txt unavailable')

  return async (path) => {
    if (stopped) stop()
    let url = new URL(path, host)
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      if (url.origin !== host) throw new Error('page moved to another site')
      if (robots.status === 200 && !robotsAllow(robots.text, url.pathname + url.search)) stop()
      await wait(PAUSE_MS)
      const reply = await visit(url.href)
      if (reply.status < 300 || reply.status >= 400 || !reply.location) {
        return { status: reply.status, text: reply.text, bytes: reply.bytes ?? new TextEncoder().encode(reply.text), url: url.href }
      }
      url = new URL(reply.location, url)
    }
    throw new Error('too many redirects')
  }
}
export const stateAfter = (error: unknown): WatchState => error instanceof Refused ? 'refused' : 'failed'

/** Open once on first use. Every consumer sees the same robots policy and refusals. */
export function siteReader(host: string, get: GetPage, wait: Wait) {
  let site: ReturnType<typeof openSite> | undefined
  return async (path: string) => {
    site ??= openSite(host, get, wait)
    return (await site)(path)
  }
}
