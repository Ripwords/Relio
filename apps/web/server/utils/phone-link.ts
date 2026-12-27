import type { H3Event } from 'h3'
import { FILE_NAME_HEADER, LINK_HEADER } from '../../shared/phone-link'

/** The link a phone sent. Only its header is read: never the address, a cookie or the body. */
export const linkTokenOf = (event: H3Event): string => getHeader(event, LINK_HEADER) ?? ''

/** The name the phone gave before sending the file, to show while it arrives. */
export function fileNameOf(event: H3Event): string {
  const sent = getHeader(event, FILE_NAME_HEADER) ?? ''
  try { return decodeURIComponent(sent).replace(/\p{Cc}/gu, '').trim() }
  catch { return '' }
}
