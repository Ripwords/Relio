import { getDb } from '../../../../db/client'
import { toJpeg } from '../../../lib/read-file'
import { openDocument } from '../../../services/documents'

/** Shows the document, or with ?download=1 hands back the exact file that was added. */
export default defineEventHandler(async (event) => {
  const { bytes, mime, fileName } = await openDocument(getDb(), vault(), idOf(event))
  const download = getQuery(event).download === '1'
  const convert = mime === 'image/heic' && !download
  setHeader(event, 'Content-Type', convert ? 'image/jpeg' : mime)
  setHeader(event, 'Content-Disposition', `${download ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(fileName).replace(/['()*]/g, c => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}`)
  if (mime !== 'application/pdf') setHeader(event, 'Content-Security-Policy', 'default-src \'none\'; sandbox')
  return convert ? toJpeg(bytes) : bytes
})
