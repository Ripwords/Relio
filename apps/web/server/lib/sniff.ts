export const documentMimes = ['image/jpeg', 'image/png', 'image/heic', 'application/pdf'] as const
export type DocumentMime = (typeof documentMimes)[number]

const HEIC_BRANDS = new Set(['heic', 'heix', 'heim', 'heis', 'hevc', 'hevx', 'mif1', 'msf1'])

/** The type comes from the bytes. A name or header sent by a browser proves nothing. */
export function sniff(bytes: Uint8Array): DocumentMime | null {
  const text = (from: number, to: number): string => Buffer.from(bytes.subarray(from, to)).toString('latin1')
  if (bytes[0] === 0xFF && bytes[1] === 0xD8 && bytes[2] === 0xFF) return 'image/jpeg'
  if (text(0, 8) === '\x89PNG\r\n\x1A\n') return 'image/png'
  if (text(0, 1024).includes('%PDF-')) return 'application/pdf'
  if (text(4, 8) === 'ftyp' && HEIC_BRANDS.has(text(8, 12))) return 'image/heic'
  return null
}

export const extensionOf: Record<DocumentMime, string> = {
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/heic': 'heic', 'application/pdf': 'pdf',
}
