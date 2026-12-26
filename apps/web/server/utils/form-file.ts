import type { H3Event } from 'h3'
import { readLimited } from './read-limited'

const FORM_OVERHEAD = 16 * 1024

/** The one file in a form, or null when there is none. The framework's own form reader needs many times the memory for a large file. */
export async function formFile(event: H3Event, max: number): Promise<{ name: string, bytes: Buffer<ArrayBuffer> } | null> {
  const body = await readLimited(event.node.req, max + FORM_OVERHEAD)
  if (!body) throw createError({ statusCode: 413, statusMessage: `This file is larger than ${max / 1024 / 1024} MB.` })
  const form = await new Response(body, { headers: { 'content-type': getHeader(event, 'content-type') ?? '' } }).formData().catch(() => null)
  const file = form?.get('file')
  return file && typeof file !== 'string' && file.name ? { name: file.name, bytes: Buffer.from(await file.arrayBuffer()) } : null
}
