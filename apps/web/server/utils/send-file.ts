import type { H3Event } from 'h3'
import { toJpeg } from '../lib/photo'
import type { DocumentMime } from '../lib/sniff'

/** Shows a file in the browser, or with ?download=1 hands back exactly what was added. */
export async function sendFile(event: H3Event, { bytes, mime, name }: { bytes: Buffer, mime: DocumentMime, name: string }): Promise<Buffer> {
  const download = getQuery(event).download === '1'
  const convert = mime === 'image/heic' && !download
  setHeader(event, 'Content-Type', convert ? 'image/jpeg' : mime)
  setHeader(event, 'Content-Disposition', `${download ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(name).replace(/['()*]/g, c => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}`)
  if (mime !== 'application/pdf') setHeader(event, 'Content-Security-Policy', 'default-src \'none\'; sandbox')
  return convert ? Buffer.from(await toJpeg(bytes)) : bytes
}
