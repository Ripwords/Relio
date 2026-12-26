import type { Readable } from 'node:stream'

/** The whole body, or null when it is larger than `max`. A phone may not say the size first, so it is counted as it arrives. */
export async function readLimited(request: Readable & { headers: { 'content-length'?: string } }, max: number): Promise<Buffer<ArrayBuffer> | null> {
  const announced = Number(request.headers['content-length'] ?? 0)
  // An answer sent while the phone is still sending is often lost, so the rest is heard and dropped, up to a point.
  const enough = max * 4
  if (announced > enough) return null
  let chunks: Buffer[] = []
  let size = 0
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    size += chunk.length
    if (size > enough) return null
    if (Math.max(size, announced) > max) chunks = []
    else chunks.push(chunk)
  }
  return size > max ? null : Buffer.concat(chunks)
}
