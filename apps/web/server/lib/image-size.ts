import type { DocumentMime } from './sniff'

function jpegPixels(bytes: Buffer): number | null {
  let at = 2
  while (at + 9 <= bytes.length) {
    if (bytes[at] !== 0xFF) return null
    const marker = bytes[at + 1] ?? 0
    if (marker === 0xFF) { at += 1; continue }
    // C4, C8 and CC share the range of the frame headers but are not one.
    if (marker >= 0xC0 && marker <= 0xCF && ![0xC4, 0xC8, 0xCC].includes(marker)) return bytes.readUInt16BE(at + 5) * bytes.readUInt16BE(at + 7)
    at += 2 + bytes.readUInt16BE(at + 2)
  }
  return null
}

/** The file lists a size for the photo and for each tile and thumbnail in it. The photo is the largest. */
function heicPixels(bytes: Buffer): number | null {
  let largest: number | null = null
  for (let at = bytes.indexOf('ispe'); at !== -1 && at + 16 <= bytes.length; at = bytes.indexOf('ispe', at + 4)) {
    // The same four letters can turn up inside the picture itself.
    if (bytes.readUInt32BE(at - 4) === 20) largest = Math.max(largest ?? 0, bytes.readUInt32BE(at + 8) * bytes.readUInt32BE(at + 12))
  }
  return largest
}

/** How many pixels a photo has, from its header. Null when the header does not say. */
export function pixelsIn(image: Uint8Array, mime: DocumentMime): number | null {
  const bytes = Buffer.from(image.buffer, image.byteOffset, image.byteLength)
  if (mime === 'image/png') return bytes.length >= 24 ? bytes.readUInt32BE(16) * bytes.readUInt32BE(20) : null
  if (mime === 'image/jpeg') return jpegPixels(bytes)
  if (mime === 'image/heic') return heicPixels(bytes)
  return null
}
