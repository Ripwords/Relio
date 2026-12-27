/** A link ends this long after the computer that opened it last looked. */
export const LINK_IDLE_MS = 10 * 60_000
/** And never lasts longer than this, however long the computer looks. */
export const LINK_CAP_MS = 60 * 60_000
export const LINK_MAX_FILES = 30
/** Files it refused count here too, so a link cannot be used to keep the server busy. */
export const LINK_MAX_TRIES = 60
/** A file that has been arriving this long is taken as lost. */
export const LINK_LOST_MS = 3 * 60_000

/** The same words for a link that was stopped, ran out or never was. */
export const LINK_ENDED = 'This link has ended. Open a new one on your computer.'
export const LINK_FULL = 'This link has taken all the files it can. Open a new one on your computer.'
/** Another file from the same link is still arriving. The phone waits and sends it again. */
export const LINK_BUSY = 'Wait for the last file to finish.'
export const LINK_BUSY_STATUS = 409

/** The headers the phone's page sends. The link is never part of an address a server sees. */
export const LINK_HEADER = 'relio-link'
export const FILE_NAME_HEADER = 'relio-file-name'

const TOKEN = /^[\w-]{43}$/
export const isLinkToken = (text: string): boolean => TOKEN.test(text)

/** The link in the part of a page's address after the #, or null. */
export function tokenIn(hash: string): string | null {
  const token = hash.startsWith('#') ? hash.slice(1) : ''
  return isLinkToken(token) ? token : null
}

/** After the #, so it reaches the phone's browser but no server, proxy or log on the way. */
export const phoneUrl = (origin: string, token: string): string => `${origin}/phone#${token}`

const ONLY_THIS_COMPUTER = /^(localhost|.*\.localhost|127(\.\d+){3}|0\.0\.0\.0|\[::1?\])$/

function originOf(address: string | null): string | null {
  if (!address || !URL.canParse(address)) return null
  const url = new URL(address)
  return ['http:', 'https:'].includes(url.protocol) && !ONLY_THIS_COMPUTER.test(url.hostname) ? url.origin : null
}

/** Where a phone can open Relio: the public address when one is set, or else the one this browser is using. */
export function phoneAddress(publicOrigin: string | null, browserOrigin: string): { origin: string } | { problem: string } {
  const origin = originOf(publicOrigin) ?? originOf(browserOrigin)
  return origin ? { origin } : { problem: 'A phone cannot open this address. Open Relio by its network address, then try again.' }
}

export function openFor(secondsLeft: number): string {
  const minutes = Math.max(1, Math.ceil(secondsLeft / 60))
  return `Open for ${minutes} more ${minutes === 1 ? 'minute' : 'minutes'}`
}

/** What became of a file, as the computer shows it. `lost` is one that started arriving and never finished. */
export const statusWords = {
  arriving: 'Arriving',
  added: 'Added',
  duplicate: 'Already in Relio',
  wrong: 'Not a photo or PDF',
  large: 'Larger than 25 MB',
  failed: 'Could not be added',
  lost: 'Did not arrive',
} as const
export type LinkFileStatus = keyof typeof statusWords

/** The line above the phone's list. `left` is what is waiting or on its way. */
export function sentWords({ sent, notSent, left }: { sent: number, notSent: number, left: number }): string {
  if (left) return `Sending ${sent + notSent + 1} of ${sent + notSent + left}`
  return [sent || !notSent ? `${sent} sent` : null, notSent ? `${notSent} not sent` : null].filter(Boolean).join(', ')
}

/** The line under the computer's list. */
export function arrivedWords(statuses: LinkFileStatus[]): string {
  const count = (status: LinkFileStatus): number => statuses.filter(s => s === status).length
  const [added, had, arriving] = [count('added'), count('duplicate'), count('arriving')]
  return [added || !(had || arriving) ? `${added} added` : null, had ? `${had} already in Relio` : null, arriving ? `${arriving} arriving` : null].filter(Boolean).join(', ')
}

/** Why a file is not worth sending, from its size alone, or null. */
export function notSendable(bytes: number, limit: number): string | null {
  return bytes === 0 ? 'This file is empty' : bytes > limit ? statusWords.large : null
}
